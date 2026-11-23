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
  /** Numeração das linhas conferida pela tinta na imagem, ou divergente (o professor confere). */
  lineCheck?: 'conferida' | 'divergente'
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
- Linha pulada pelo aluno continua contando: devolva-a com words vazio e mantenha a numeração das seguintes.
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

/** Trechos de tinta numa linha: colunas escuras agrupadas, separadas por espaços maiores que `gap`. */
export function inkSegments(columnInk: number[], gap: number, minWidth: number): Array<[number, number]> {
  const segments: Array<[number, number]> = []
  let start = -1
  let lastInk = -1
  columnInk.forEach((value, x) => {
    if (value <= 0) return
    if (start < 0) start = x
    else if (x - lastInk > gap) { segments.push([start, lastInk]); start = x }
    lastInk = x
  })
  if (start >= 0) segments.push([start, lastInk])
  return segments.filter(([a, b]) => b - a + 1 >= minWidth)
}

/**
 * A IA lê bem o texto, mas mede mal a posição. Aqui a posição vem da imagem:
 * se a linha tem um bloco de tinta por palavra, cada palavra fica no seu
 * bloco; senão, as posições da IA são reescaladas para o trecho real de tinta.
 */
export function alignLineToInk(words: TranscribedWord[], columnInk: number[], pxPerMm: number): TranscribedWord[] {
  if (!words.length) return words
  const width = columnInk.length
  const segments = inkSegments(columnInk, Math.round(1.6 * pxPerMm), Math.max(2, Math.round(0.4 * pxPerMm)))
  if (!segments.length) return words
  if (segments.length === words.length) return words.map((word, index) => ({ ...word, x0: segments[index]![0] / width, x1: (segments[index]![1] + 1) / width }))
  const inkStart = segments[0]![0] / width
  const inkEnd = (segments.at(-1)![1] + 1) / width
  const modelStart = words[0]!.x0
  const modelSpan = Math.max(0.01, words.at(-1)!.x1 - modelStart)
  const scale = (inkEnd - inkStart) / modelSpan
  const rescaled = words.map((word) => ({ ...word, x0: inkStart + (word.x0 - modelStart) * scale, x1: inkStart + (word.x1 - modelStart) * scale }))
  // Cada bloco de tinta vai para a palavra cujo trecho reescalado contém o meio do bloco (ou a mais próxima).
  const assigned = rescaled.map(() => [] as Array<[number, number]>)
  for (const segment of segments) {
    const middle = (segment[0] + segment[1] + 1) / 2 / width
    let best = 0
    let bestDistance = Infinity
    rescaled.forEach((word, index) => {
      const distance = middle < word.x0 ? word.x0 - middle : middle > word.x1 ? middle - word.x1 : 0
      if (distance < bestDistance) { best = index; bestDistance = distance }
    })
    assigned[best]!.push(segment)
  }
  const centers = rescaled.map((word) => (word.x0 + word.x1) / 2)
  const snapped = rescaled.map((word, index) => {
    const own = assigned[index]!
    if (!own.length) return word
    const x0 = own[0]![0] / width
    const x1 = (own.at(-1)![1] + 1) / width
    // Bloco que cobre o meio de outra palavra junta palavras: aí a escala é mais confiável.
    const coversNeighbor = centers.some((center, other) => other !== index && center > x0 && center < x1)
    return coversNeighbor ? word : { ...word, x0, x1 }
  })
  // Mantém a ordem: uma palavra sem bloco próprio não invade as vizinhas.
  for (let index = 1; index < snapped.length; index++) {
    const previous = snapped[index - 1]!
    const current = snapped[index]!
    if (current.x0 < previous.x1) snapped[index] = { ...current, x0: previous.x1, x1: Math.max(current.x1, previous.x1 + 0.005) }
  }
  return snapped
}

/**
 * Limite de tinta calculado pelo papel do próprio scan: caneta clara ou
 * escura, o que fica bem abaixo do tom do papel é escrita. Pautas impressas
 * ficam fora porque as faixas medidas não incluem a linha da pauta.
 */
export function inkThreshold(gray: Uint8Array | Buffer) {
  const histogram = new Array<number>(256).fill(0)
  for (let index = 0; index < gray.length; index += 3) histogram[gray[index]!]! += 1
  let paper = 255
  let peak = -1
  for (let value = 128; value < 256; value++) if (histogram[value]! > peak) { peak = histogram[value]!; paper = value }
  return Math.max(110, Math.min(180, paper - 75))
}

/**
 * A IA costuma não contar linha pulada e numera o texto uma linha acima.
 * Quando o número de linhas com tinta bate com o de linhas transcritas, a
 * numeração vem da imagem: a n-ésima linha escrita vai para a n-ésima pauta com tinta.
 */
export function renumberByInk(lines: TranscribedLine[], inkedBands: number[]): { lines: TranscribedLine[]; matched: boolean } {
  const written = lines.filter((line) => line.words.length)
  if (!written.length || written.length !== inkedBands.length) return { lines, matched: written.length === inkedBands.length }
  const byBand = new Map(written.map((line, index) => [inkedBands[index]!, line.words]))
  return { lines: lines.map((line) => ({ number: line.number, words: byBand.get(line.number) ?? [] })), matched: true }
}

/** Mede a tinta de cada linha no recorte da área de escrita, corrige a numeração e alinha as palavras. */
export async function alignTranscriptionToInk(writingArea: Buffer, transcription: Omit<EssayTranscription, 'model'>, totalLines: number) {
  const geometry = essayWritingGeometry(totalLines)
  const { data, info } = await sharp(writingArea).greyscale().raw().toBuffer({ resolveWithObject: true })
  const pxPerMm = info.width / (geometry.rightMm - geometry.marginLineMm)
  const lineHeight = geometry.spacingMm * pxPerMm
  // Ignora 1,5 mm à esquerda (linha de margem) e as pautas, que são claras demais para passar no limiar.
  const skipLeft = Math.round(1.5 * pxPerMm)

  const ink = inkThreshold(data)
  // Pauta com tinta: miolo da faixa (sem pernas de letras da linha de cima) com escrita em mais de 1% da largura.
  const inkedBands: number[] = []
  for (let number = 1; number <= totalLines; number++) {
    const top = Math.round((number - 1) * lineHeight + lineHeight * 0.3)
    const bottom = Math.min(info.height, Math.round(number * lineHeight - lineHeight * 0.12))
    if (top >= info.height) break
    let inkColumns = 0
    for (let x = skipLeft; x < info.width; x++) {
      let dark = 0
      for (let y = top; y < bottom; y++) if (data[y * info.width + x]! < ink) dark++
      if (dark >= 2) inkColumns++
    }
    if (inkColumns > info.width * 0.01) inkedBands.push(number)
  }
  const renumbered = renumberByInk(transcription.lines, inkedBands)

  const lines = renumbered.lines.map((line) => {
    if (!line.words.length) return line
    const top = Math.max(0, Math.round((line.number - 1) * lineHeight + lineHeight * 0.15))
    const bottom = Math.min(info.height, Math.round(line.number * lineHeight - lineHeight * 0.08))
    const columnInk = new Array<number>(info.width).fill(0)
    for (let y = top; y < bottom; y++) {
      const row = y * info.width
      for (let x = skipLeft; x < info.width; x++) if (data[row + x]! < ink) columnInk[x]! += 1
    }
    const threshold = Math.max(1, Math.round((bottom - top) * 0.04))
    return { ...line, words: alignLineToInk(line.words, columnInk.map((value) => (value >= threshold ? value : 0)), pxPerMm) }
  })
  // lineCheck avisa o professor quando a numeração não pôde ser conferida na imagem.
  return { ...transcription, lines, lineCheck: renumbered.matched ? 'conferida' as const : 'divergente' as const }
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
    const aligned = await alignTranscriptionToInk(image, normalizeTranscription(parsed.data, totalLines), totalLines)
    return { ...aligned, model: profile.model }
  } catch (error) {
    // Só a mensagem técnica: nunca o texto transcrito nem a imagem.
    console.warn('[essays/transcription] falha', error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 300) : 'erro desconhecido')
    await recordAiOperation({ operation: OPERATION, provider: profile.provider, model: profile.model, status: 'failed', attempt: 1, durationMs: Date.now() - startedAt, errorCode: error instanceof EssayTranscriptionError ? error.failureCode : classifyAiFailure(error), modelProfileId: profile.id })
    if (error instanceof EssayTranscriptionError || error instanceof AiBudgetExceededError) throw error
    throw new EssayTranscriptionError('Não foi possível transcrever a redação agora.', classifyAiFailure(error))
  } finally {
    reservation?.release()
  }
}
