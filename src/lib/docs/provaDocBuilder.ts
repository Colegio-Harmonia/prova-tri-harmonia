import { writeGoogleDoc } from './googleWrite'
import { presentAcervoQuestion, presentAcervoExam } from '@/lib/exams/acervoPresentation'
import { questionPrintAttribution, isQuestionImageApproved, isOriginalBankImage } from '@/lib/exams/questionOrigin'
import { hasOnlyInlineAcervoMedia, inlineAcervoMediaIds, type AcervoContentPart } from '@/lib/exams/acervoMedia'
import { buildAcervoImageCache } from './acervoImageCache'
import type { docs_v1 } from 'googleapis'
import type { ExamGenerationResult } from '@/lib/gemini/examSchema'
import { findMarkerRange } from './richTextInsert'
import { splitBoldSegments } from '@/lib/text/markdownBold'
import type { AssessmentMeta } from './assessmentMeta'
import { splitLatexSegments, IMAGE_ALTERNATIVE_PLACEHOLDER } from '@/lib/math/latexRender'
import { splitCommandVerbs, shouldBoldCommandVerbs, isEnglishSubject, type CommandVerbOptions } from './commandVerbs'
import { prepareQuestionImages } from './questionImageCache'
import { buildLatexImageCache, type LatexImageCache, type LatexImageInfo } from './latexImageCache'
import { buildMarkdownTableImageCache, splitMarkdownTables, type MarkdownTableImageCache } from './markdownTableImageCache'

const BLANK_LINE = '_'.repeat(60)
// Figura de alternativa do ENEM: menor que a imagem de apoio, pra caber as
// 5 alternativas sem empurrar a questão por várias páginas.
const ALTERNATIVE_IMAGE_SIZE = { widthPt: 150, heightPt: 110 }

type ProvaOp =
  | { kind: 'text'; text: string; bold?: boolean }
  // `size` preserva a proporção de figuras e o tamanho das fórmulas inline.
  | { kind: 'image'; driveFileId: string; size?: { widthPt: number; heightPt: number } }

/**
 * Quebra um texto em ops de texto/imagem, trocando cada $...$ pela fórmula
 * já renderizada (via latexCache) — quando uma fórmula não resolveu (falha
 * de rede no serviço externo), cai pro LaTeX cru em vez de sumir com o
 * conteúdo da questão.
 */
export function textToOps(text: string, latexCache: LatexImageCache, bold?: boolean, commandVerbs?: CommandVerbOptions | null): ProvaOp[] {
  // `**trecho**` vira negrito real no Docs (sem os asteriscos) — a Docs API
  // insere texto cru e não interpreta Markdown. A Prova Adaptada (TDAH) pede
  // essa marcação à IA explicitamente.
  return splitBoldSegments(text).flatMap((part) => plainTextToOps(part.text, latexCache, part.bold || bold, commandVerbs))
}

function plainTextToOps(text: string, latexCache: LatexImageCache, bold?: boolean, commandVerbs?: CommandVerbOptions | null): ProvaOp[] {
  return splitLatexSegments(text).flatMap((seg): ProvaOp[] => {
    if (seg.type === 'text') {
      if (!seg.content) return []
      // Só o enunciado passa `commandVerbs`: os verbos de comando saem em
      // negrito e o restante do texto mantém o peso normal.
      if (commandVerbs) {
        return splitCommandVerbs(seg.content, commandVerbs).map((part): ProvaOp => ({ kind: 'text', text: part.text, bold: part.bold || bold }))
      }
      return [{ kind: 'text', text: seg.content, bold }]
    }
    const info = latexCache.get(seg.latex)
    return info
      ? [{ kind: 'image', driveFileId: info.driveFileId, size: { widthPt: info.widthPt, heightPt: info.heightPt } }]
      : [{ kind: 'text', text: seg.latex, bold }]
  })
}

function markdownTextToOps(text: string, latexCache: LatexImageCache, tableCache: MarkdownTableImageCache, bold?: boolean, commandVerbs?: CommandVerbOptions | null): ProvaOp[] {
  return splitMarkdownTables(text).flatMap((block): ProvaOp[] => {
    if (block.kind === 'text') return textToOps(block.text, latexCache, bold, commandVerbs)
    const image = tableCache.get(block.table.raw)
    // A tabela nunca desaparece se o Drive ou o renderer falhar: conserva o
    // Markdown original como fallback, em vez de publicar uma questão vazia.
    if (!image) return textToOps(block.table.raw, latexCache, bold)
    return [
      { kind: 'image', driveFileId: image.driveFileId, size: { widthPt: image.widthPt, heightPt: image.heightPt } },
      { kind: 'text', text: '\n' },
    ]
  })
}

/**
 * Builds a sequence of text/image ops per question instead of one plain-text
 * blob, so approved question images (e outra vez as fórmulas matemáticas)
 * land right after the statement/support text — a single insertText call
 * can't interleave inline images.
 */
export type ProvaBuildOptions = {
  // Linhas de resposta das descritivas — a Prova Adaptada (discalculia)
  // usa espaço ampliado de cálculo sem mexer no default da prova comum.
  discursiveBlankLines?: number
  originalMedia?: Map<number, LatexImageInfo>
}

export function buildProvaOps(exam: ExamGenerationResult, latexCache: LatexImageCache, tableCache: MarkdownTableImageCache, options: ProvaBuildOptions = {}): ProvaOp[] {
  const discursiveBlankLines = options.discursiveBlankLines ?? 5
  const ops: ProvaOp[] = []
  const sourceTextOps = (text: string, parts?: AcervoContentPart[], commands?: CommandVerbOptions | null): ProvaOp[] => {
    if (!parts) return markdownTextToOps(text, latexCache, tableCache, undefined, commands)
    return parts.flatMap((part): ProvaOp[] => {
      if (part.type === 'text') return markdownTextToOps(part.text, latexCache, tableCache, undefined, commands)
      const image = options.originalMedia?.get(part.mediaId)
      if (!image) return [{ kind: 'text', text: '[Fórmula na imagem original da questão]' }]
      const scale = part.width ? Math.min(part.width * 0.75 / image.widthPt, 1) : 1
      return [{ kind: 'image', driveFileId: image.driveFileId, size: { widthPt: image.widthPt * scale, heightPt: image.heightPt * scale } }]
    })
  }
  // Negrito nos verbos de comando do enunciado: só Fundamental 1 e 2.
  const commandVerbs: CommandVerbOptions | null = shouldBoldCommandVerbs(exam.metadata.segment)
    ? { includeEnglish: isEnglishSubject(exam.metadata.subject) }
    : null

  for (const originalQuestion of exam.questions) {
    const q = presentAcervoQuestion(originalQuestion)
    // O número abre o bloco e o texto de apoio vem ANTES do enunciado —
    // mesma ordem da tela de revisão. Questão do banco ENEM tem enunciado
    // que é continuação direta do apoio ("Ao abaixar o fogo, reduz-se a
    // chama, pois assim evita-se o(a)") e fica incompreensível impressa na
    // ordem inversa.
    const attribution = questionPrintAttribution(q)
    if (attribution) ops.push({ kind: 'text', text: `(${attribution})\n` })
    ops.push({ kind: 'text', text: `${q.number}. ` })

    if (q.supportText) {
      ops.push(...markdownTextToOps(q.supportText, latexCache, tableCache))
      ops.push({ kind: 'text', text: '\n' })
    }

    ops.push(...sourceTextOps(q.statement, q.acervoInlineContent?.statement, commandVerbs))
    ops.push({ kind: 'text', text: '\n' })

    const inlineImagesComplete = hasOnlyInlineAcervoMedia(q) && inlineAcervoMediaIds(q).every((id) => options.originalMedia?.has(id))
    if (isQuestionImageApproved(q) && !(isOriginalBankImage(q) && inlineImagesComplete)) {
      ops.push({ kind: 'image', driveFileId: q.image.driveFileId, ...(q.image.width && q.image.height ? { size: questionImageSize(q.image.width, q.image.height) } : {}) })
      ops.push({ kind: 'text', text: '\n' })
    }

    if (q.type === 'objetiva' && q.alternatives) {
      for (const alt of q.alternatives) {
        ops.push({ kind: 'text', text: `${alt.letter}) ` })
        // Alternativa-imagem do ENEM chega com text null: marca em vez de
        // imprimir em branco (e o markdownTextToOps já é null-safe).
        if (alt.image) ops.push({ kind: 'image', driveFileId: alt.image.driveFileId, size: ALTERNATIVE_IMAGE_SIZE })
        else ops.push(...sourceTextOps(alt.text || IMAGE_ALTERNATIVE_PLACEHOLDER, q.acervoInlineContent?.alternatives?.[alt.letter]))
        ops.push({ kind: 'text', text: '\n' })
      }
    } else {
      for (let i = 0; i < discursiveBlankLines; i++) {
        ops.push({ kind: 'text', text: `${BLANK_LINE}\n` })
      }
    }

    ops.push({ kind: 'text', text: '\n' })
  }

  return ops
}

export function questionImageSize(width: number, height: number): { widthPt: number; heightPt: number } {
  const scale = Math.min(420 / width, 300 / height, 0.75)
  return { widthPt: width * scale, heightPt: height * scale }
}

// Imagem de apoio "grande" (foto/mapa/gráfico da questão) quando o op não
// carrega um `size` próprio — fórmula matemática sempre carrega o dela.
const DEFAULT_IMAGE_SIZE = { width: { magnitude: 320, unit: 'PT' } }

export function buildOpsRequests(ops: ProvaOp[], startIndex: number): docs_v1.Schema$Request[] {
  const requests: docs_v1.Schema$Request[] = []
  let cursor = startIndex

  for (const op of ops) {
    if (op.kind === 'text') {
      requests.push({ insertText: { location: { index: cursor }, text: op.text } })
      // O texto inserido herda o estilo do marcador {{CORPO_PROVA}}. Como o
      // template pode deixá-lo em negrito, sempre definimos o peso do corpo
      // de forma explícita para não transformar toda a prova em título.
      requests.push({
        updateTextStyle: {
          range: { startIndex: cursor, endIndex: cursor + op.text.length },
          textStyle: { bold: op.bold ?? false },
          fields: 'bold',
        },
      })
      cursor += op.text.length
    } else {
      requests.push({
        insertInlineImage: {
          location: { index: cursor },
          uri: `https://drive.google.com/uc?id=${op.driveFileId}`,
          objectSize: op.size
            ? { width: { magnitude: op.size.widthPt, unit: 'PT' }, height: { magnitude: op.size.heightPt, unit: 'PT' } }
            : DEFAULT_IMAGE_SIZE,
        },
      })
      // An inline image occupies exactly one index position in the Docs
      // content model, same as a single character.
      cursor += 1
    }
  }

  return requests
}

/**
 * Fills the header placeholders and the {{CORPO_PROVA}} marker on a copy of
 * the Prova template. No gabarito/BNCC info is written to this doc, per the
 * spec's explicit rule.
 */
export async function applyProvaContent(
  docs: docs_v1.Docs,
  documentId: string,
  exam: ExamGenerationResult,
  meta: AssessmentMeta,
  options: ProvaBuildOptions = {},
): Promise<void> {
  await writeGoogleDoc(docs, {
    documentId,
    requestBody: {
      requests: [
        { replaceAllText: { containsText: { text: '{{ANO}}', matchCase: true }, replaceText: meta.ano } },
        { replaceAllText: { containsText: { text: '{{BIMESTRE}}', matchCase: true }, replaceText: meta.bimestre } },
        { replaceAllText: { containsText: { text: '{{DISCIPLINA}}', matchCase: true }, replaceText: meta.disciplina } },
        { replaceAllText: { containsText: { text: '{{TITULO_PROVA}}', matchCase: true }, replaceText: meta.tituloProva } },
      ],
    },
  })

  const { data: document } = await docs.documents.get({ documentId })
  const markerRange = findMarkerRange(document, '{{CORPO_PROVA}}')
  if (!markerRange) throw new Error('Marcador {{CORPO_PROVA}} não encontrado no template da Prova.')

  const preparedExam = await prepareQuestionImages(presentAcervoExam(exam))
  const originalMedia = await buildAcervoImageCache(preparedExam, 'inline')
  const latexCache = await buildLatexImageCache(preparedExam)
  const tableCache = await buildMarkdownTableImageCache(exam)

  await writeGoogleDoc(docs, {
    documentId,
    requestBody: {
      requests: [
        { deleteContentRange: { range: { startIndex: markerRange.start, endIndex: markerRange.end } } },
        ...buildOpsRequests(buildProvaOps(preparedExam, latexCache, tableCache, { ...options, originalMedia }), markerRange.start),
      ],
    },
  })
}
