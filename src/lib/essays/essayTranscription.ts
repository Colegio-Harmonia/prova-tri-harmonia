import axios from 'axios'
import sharp from 'sharp'
import { z } from 'zod'
import { AiBudgetExceededError, reserveAiOperation } from '@/lib/ai/operationBudget'
import { classifyAiFailure, normalizeAiUsage, recordAiOperation } from '@/lib/ai/operationTelemetry'
import { activeAiModel, estimateAiCostMicrousd } from '@/lib/ai/modelProfiles'
import { parseResponseJson } from '@/lib/gemini/responseJson'
import { essayWritingGeometry } from './essaySheetPdf'

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models'
const ANTHROPIC_MESSAGES_URL = 'https://api.anthropic.com/v1/messages'
const OPERATION = 'scans/essay-transcription'

export class EssayTranscriptionError extends Error {
  constructor(message: string, readonly failureCode: string) {
    super(message)
    this.name = 'EssayTranscriptionError'
  }
}

/** Palavra com posição horizontal como fração da largura útil da linha (0 a 1). */
export type TranscribedWord = { t: string; x0: number; x1: number }
export type TranscribedLine = { number: number; words: TranscribedWord[] }
export type EssayTranscription = {
  lines: TranscribedLine[]
  legible: boolean
  model: string
  /** true quando o professor editou o texto depois da IA. */
  editedByTeacher?: boolean
}

const responseSchema = z.object({
  legible: z.boolean(),
  lines: z.array(z.object({
    number: z.number().int(),
    words: z.array(z.object({ t: z.string(), x0: z.number(), x1: z.number() })),
  })),
})

export function lineText(line: TranscribedLine) {
  return line.words.map((word) => word.t).join(' ')
}

/** Garante 1..N linhas, posições dentro de 0-1 e em ordem; descarta o que a IA inventou fora da folha. */
export function normalizeTranscription(raw: z.infer<typeof responseSchema>, totalLines: number): Omit<EssayTranscription, 'model'> {
  const byNumber = new Map<number, TranscribedWord[]>()
  for (const line of raw.lines) {
    if (line.number < 1 || line.number > totalLines) continue
    const words = line.words
      .map((word) => ({ t: word.t.trim(), x0: Math.max(0, Math.min(1, word.x0)), x1: Math.max(0, Math.min(1, word.x1)) }))
      .filter((word) => word.t)
      .map((word) => (word.x1 > word.x0 ? word : { ...word, x1: Math.min(1, word.x0 + 0.02) }))
      .sort((a, b) => a.x0 - b.x0)
    byNumber.set(line.number, [...(byNumber.get(line.number) ?? []), ...words])
  }
  return { legible: raw.legible, lines: Array.from({ length: totalLines }, (_, index) => ({ number: index + 1, words: byNumber.get(index + 1) ?? [] })) }
}

/**
 * Quando o professor corrige o texto de uma linha, as palavras novas ganham
 * posições proporcionais ao tamanho dentro do trecho que a linha já ocupava.
 */
export function respaceLine(line: TranscribedLine, text: string): TranscribedLine {
  const tokens = text.split(/\s+/).filter(Boolean)
  if (!tokens.length) return { number: line.number, words: [] }
  const start = line.words[0]?.x0 ?? 0
  const end = line.words.at(-1)?.x1 ?? Math.min(1, 0.02 * text.length + 0.05)
  const totalChars = tokens.reduce((sum, token) => sum + token.length + 1, 0)
  let cursor = start
  return {
    number: line.number,
    words: tokens.map((token) => {
      const width = ((token.length + 1) / totalChars) * (end - start)
      const word = { t: token, x0: cursor, x1: cursor + width * 0.9 }
      cursor += width
      return word
    }),
  }
}

export function transcriptionPrompt(totalLines: number) {
  return `A imagem mostra a área de escrita de uma folha de redação manuscrita, com ${totalLines} linhas pautadas. A linha 1 é a faixa mais alta e a linha ${totalLines} a mais baixa; cada linha é a faixa acima de um traço horizontal.

Transcreva LITERALMENTE o que o aluno escreveu:
- Preserve erros de ortografia, acentuação, pontuação e concordância. Não corrija nada.
- Use [?] para uma palavra ilegível.
- Linha em branco: words vazio.
- Ignore rabiscos riscados pelo aluno.

Para cada palavra, informe x0 e x1: onde ela começa e termina, como fração da largura da imagem (0 = borda esquerda, 1 = borda direita).

Responda só com JSON: {"legible": true|false, "lines": [{"number": 1, "words": [{"t": "palavra", "x0": 0.05, "x1": 0.13}]}]}`
}

/** Recorte só da área das linhas: sem nome do aluno nem QR, que não vão ao provedor. */
export async function cropWritingArea(canonicalJpeg: Buffer, totalLines: number) {
  const geometry = essayWritingGeometry(totalLines)
  const meta = await sharp(canonicalJpeg).metadata()
  const width = meta.width ?? 1654
  const height = meta.height ?? 2339
  const pxPerMmX = width / geometry.pageWidthMm
  const pxPerMmY = height / geometry.pageHeightMm
  const left = Math.round(geometry.marginLineMm * pxPerMmX)
  const top = Math.round(geometry.linesTopMm * pxPerMmY)
  const cropWidth = Math.round((geometry.rightMm - geometry.marginLineMm) * pxPerMmX)
  const cropHeight = Math.min(height - top, Math.round((totalLines * geometry.spacingMm + 1.5) * pxPerMmY))
  return sharp(canonicalJpeg).extract({ left, top, width: cropWidth, height: cropHeight }).jpeg({ quality: 88 }).toBuffer()
}

function providerText(provider: 'gemini' | 'anthropic', data: unknown) {
  const body = data as { content?: Array<{ type?: string; text?: string }>; candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> }
  return provider === 'anthropic' ? body.content?.find((part) => part.type === 'text')?.text : body.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('')
}

/** Transcreve a redação de uma folha já endireitada, com o modelo de leitura de respostas. */
export async function transcribeEssay(canonicalJpeg: Buffer, totalLines: number): Promise<EssayTranscription> {
  const profile = await activeAiModel('scan_transcription')
  if (profile.provider !== 'gemini' && profile.provider !== 'anthropic') throw new EssayTranscriptionError('O perfil de leitura de respostas não tem provedor visual habilitado.', 'provider_not_implemented')
  const apiKey = profile.provider === 'gemini' ? process.env.GEMINI_API_KEY : process.env.ANTHROPIC_API_KEY
  if (!apiKey) throw new EssayTranscriptionError('O provedor de leitura não está configurado neste ambiente.', 'provider_not_configured')

  const image = await cropWritingArea(canonicalJpeg, totalLines)
  const prompt = transcriptionPrompt(totalLines)
  const startedAt = Date.now()
  let reservation: Awaited<ReturnType<typeof reserveAiOperation>> | undefined
  try {
    reservation = await reserveAiOperation(OPERATION)
    const data = profile.provider === 'anthropic'
      ? (await axios.post(ANTHROPIC_MESSAGES_URL, {
          model: profile.model, max_tokens: 16_000, temperature: 0,
          messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image.toString('base64') } }, { type: 'text', text: prompt }] }],
        }, { headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, timeout: 120_000 })).data
      : (await axios.post(`${GEMINI_BASE}/${profile.model}:generateContent?key=${apiKey}`, {
          contents: [{ parts: [{ inlineData: { mimeType: 'image/jpeg', data: image.toString('base64') } }, { text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0 },
        }, { timeout: 120_000 })).data
    const text = providerText(profile.provider, data)
    if (!text) throw new EssayTranscriptionError('O provedor não devolveu a transcrição.', 'empty_response')
    const parsed = responseSchema.safeParse(parseResponseJson(text).value)
    if (!parsed.success) throw new EssayTranscriptionError('A transcrição veio em formato inesperado. Tente de novo.', 'validation_rejected')
    const usage = profile.provider === 'anthropic'
      ? normalizeAiUsage((data as { usage?: unknown }).usage)
      : normalizeAiUsage({ prompt_tokens: (data as { usageMetadata?: { promptTokenCount?: number } }).usageMetadata?.promptTokenCount, completion_tokens: (data as { usageMetadata?: { candidatesTokenCount?: number } }).usageMetadata?.candidatesTokenCount })
    await recordAiOperation({ operation: OPERATION, provider: profile.provider, model: profile.model, status: 'succeeded', attempt: 1, durationMs: Date.now() - startedAt, usage, modelProfileId: profile.id, estimatedCostMicrousd: estimateAiCostMicrousd({ model: profile, promptTokens: usage.promptTokens, completionTokens: usage.completionTokens }) })
    return { ...normalizeTranscription(parsed.data, totalLines), model: profile.model }
  } catch (error) {
    await recordAiOperation({ operation: OPERATION, provider: profile.provider, model: profile.model, status: 'failed', attempt: 1, durationMs: Date.now() - startedAt, errorCode: error instanceof EssayTranscriptionError ? error.failureCode : classifyAiFailure(error), modelProfileId: profile.id })
    if (error instanceof EssayTranscriptionError || error instanceof AiBudgetExceededError) throw error
    throw new EssayTranscriptionError('Não foi possível transcrever a redação agora.', classifyAiFailure(error))
  } finally {
    reservation?.release()
  }
}
