import { readFile } from 'fs/promises'
import { join } from 'path'
import sharp from 'sharp'
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import { scoredCriteria, type EssayAnalysis, type EssayMark } from './essayAnalysis'
import { effectiveMarks, type TeacherReview } from './essayGrading'
import { MARK_STYLE, type MarkCategoryKey } from './essayMarkStyles'
import type { EssayPromptDraft } from './essayPromptDraft'
import { ESSAY_CRITERION_LABELS, type EssayRubric } from './essayRubric'
import { essayWritingGeometry, toWinAnsi, wrapText } from './essaySheetPdf'
import type { EssayTranscription } from './essayTranscription'

const MM = 72 / 25.4
const PAGE_WIDTH = 210 * MM
const PAGE_HEIGHT = 297 * MM
const LEFT = 18 * MM
const RIGHT = PAGE_WIDTH - 18 * MM
const WIDTH = RIGHT - LEFT
const green = rgb(0, 0.525, 0.286)
const text = rgb(0.125, 0.145, 0.133)
const muted = rgb(0.35, 0.39, 0.36)
const line = rgb(0.8, 0.84, 0.81)

export type EssayFeedbackInput = {
  studentName: string
  gradeLabel: string
  bimester: number
  academicYear: number
  draft: EssayPromptDraft
  rubric: EssayRubric
  transcription: EssayTranscription
  analysis: EssayAnalysis | null
  review: TeacherReview
  finalGrade: number
  image: Buffer
}

function hexToRgb(hex: string) {
  const value = Number.parseInt(hex.slice(1), 16)
  return rgb(((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255)
}

/** Linha e palavras de uma marca, como aparecem no texto da devolutiva. */
export function markExcerpt(mark: Pick<EssayMark, 'line' | 'wordStart' | 'wordEnd'>, transcription: EssayTranscription) {
  const found = transcription.lines.find((item) => item.number === mark.line)
  return found ? found.words.slice(mark.wordStart, mark.wordEnd + 1).map((word) => word.t).join(' ') : ''
}

/** Rótulo de cada critério pontuado e o nível final, na ordem da régua. */
export function feedbackScores(rubric: EssayRubric, review: TeacherReview, analysis: EssayAnalysis | null) {
  return scoredCriteria(rubric).map((criterion) => ({
    id: criterion.id,
    label: rubric.kind === 'enem' ? `${criterion.id} · ${criterion.label}` : ESSAY_CRITERION_LABELS[criterion.id as keyof typeof ESSAY_CRITERION_LABELS]?.label ?? criterion.label,
    level: review.levels[criterion.id],
    max: criterion.levels.at(-1)!,
    justification: analysis?.scores.find((score) => score.criterion === criterion.id)?.justification ?? '',
  }))
}

/** Folha do aluno com as marcas aprovadas desenhadas por cima, como imagem única. */
export async function markedSheetImage(image: Buffer, transcription: EssayTranscription, marks: EssayMark[], totalLines: number) {
  const meta = await sharp(image).metadata()
  const W = meta.width ?? 1654
  const H = meta.height ?? 2339
  const geometry = essayWritingGeometry(totalLines)
  const sx = W / geometry.pageWidthMm
  const sy = H / geometry.pageHeightMm
  const span = geometry.rightMm - geometry.marginLineMm
  const shapes = marks.map((mark, index) => {
    const found = transcription.lines.find((item) => item.number === mark.line)
    const first = found?.words[mark.wordStart]
    const last = found?.words[mark.wordEnd]
    if (!first || !last) return ''
    const style = MARK_STYLE[mark.category as MarkCategoryKey]
    const x = (geometry.marginLineMm + first.x0 * span - 0.5) * sx
    const x2 = (geometry.marginLineMm + last.x1 * span + 0.5) * sx
    const y = (geometry.linesTopMm + (mark.line - 1) * geometry.spacingMm + geometry.spacingMm * 0.12) * sy
    const h = geometry.spacingMm * 0.86 * sy
    const underline = style.shape === 'wavy' || style.shape === 'double' ? `<line x1="${x}" y1="${y + h}" x2="${x2}" y2="${y + h}" stroke="${style.stroke}" stroke-width="3" stroke-dasharray="${style.shape === 'wavy' ? '6 4' : '0'}"/>` : ''
    const strike = style.shape === 'strike' ? `<line x1="${x}" y1="${y + h / 2}" x2="${x2}" y2="${y + h / 2}" stroke="${style.stroke}" stroke-width="2.5"/>` : ''
    // Número da marca na margem direita, para casar com a lista da página seguinte.
    const label = `<circle cx="${(geometry.rightMm + 4) * sx}" cy="${y + h / 2}" r="${2.2 * sx}" fill="#ffffff" stroke="${style.stroke}" stroke-width="2"/><text x="${(geometry.rightMm + 4) * sx}" y="${y + h / 2 + 1.2 * sx}" font-family="Helvetica, Arial, sans-serif" font-size="${3 * sx}" font-weight="bold" text-anchor="middle" fill="${style.stroke}">${index + 1}</text>`
    return `<rect x="${x}" y="${y}" width="${x2 - x}" height="${h}" rx="4" fill="${style.fill}" stroke="${style.shape === 'box' || style.shape === 'strike' || style.shape === 'ellipse' ? style.stroke : 'none'}" stroke-width="2"/>${underline}${strike}${label}`
  }).join('')
  const overlay = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${shapes}</svg>`)
  return sharp(image).composite([{ input: overlay, blend: 'over' }]).jpeg({ quality: 82 }).toBuffer()
}

type Fonts = { regular: PDFFont; bold: PDFFont; italic: PDFFont }

async function drawSummaryPages(pdf: PDFDocument, fonts: Fonts, logo: Awaited<ReturnType<PDFDocument['embedPng']>>, input: EssayFeedbackInput, marks: EssayMark[]) {
  let page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT])
  let cursor = 0
  const bottom = PAGE_HEIGHT - 16 * MM
  const y = (offset: number) => PAGE_HEIGHT - offset
  const newPage = () => { page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]); cursor = 16 * MM }
  const ensure = (height: number) => { if (cursor + height > bottom) newPage() }
  const write = (value: string, font: PDFFont, size: number, color = text, indent = 0) => {
    for (const row of wrapText(value, font, size, WIDTH - indent)) {
      ensure(size * 1.4)
      page.drawText(row, { x: LEFT + indent, y: y(cursor + size), size, font, color })
      cursor += size * 1.4
    }
  }

  page.drawRectangle({ x: LEFT, y: y(14 * MM + 16 * MM), width: WIDTH, height: 16 * MM, color: green })
  page.drawRectangle({ x: LEFT + 2.5 * MM, y: y(14 * MM + 14 * MM), width: 12 * MM, height: 12 * MM, color: rgb(1, 1, 1) })
  page.drawImage(logo, { x: LEFT + 3.5 * MM, y: y(14 * MM + 13 * MM), width: 10 * MM, height: 10 * MM })
  page.drawText('COLÉGIO HARMONIA', { x: LEFT + 17 * MM, y: y(14 * MM + 7 * MM), size: 12, font: fonts.bold, color: rgb(1, 1, 1) })
  page.drawText('DEVOLUTIVA DA REDAÇÃO', { x: LEFT + 17 * MM, y: y(14 * MM + 12.5 * MM), size: 8.5, font: fonts.regular, color: rgb(1, 1, 1) })
  const gradeText = input.finalGrade.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  page.drawText(gradeText, { x: RIGHT - 4 * MM - fonts.bold.widthOfTextAtSize(gradeText, 22), y: y(14 * MM + 11 * MM), size: 22, font: fonts.bold, color: rgb(1, 1, 1) })
  cursor = 36 * MM

  write(input.studentName, fonts.bold, 12)
  write(`${input.gradeLabel} · ${input.bimester}º bimestre de ${input.academicYear} · ${input.draft.genre}`, fonts.regular, 9, muted)
  write(`Tema: ${input.draft.theme}`, fonts.italic, 9, muted)
  cursor += 4 * MM

  write(input.rubric.kind === 'enem' ? 'COMPETÊNCIAS' : 'CRITÉRIOS', fonts.bold, 8.5, green)
  cursor += 1 * MM
  for (const score of feedbackScores(input.rubric, input.review, input.analysis)) {
    ensure(14 * MM)
    const value = `${score.level ?? '-'} / ${score.max}`
    page.drawText(toWinAnsi(score.label, fonts.bold), { x: LEFT, y: y(cursor + 10), size: 10, font: fonts.bold, color: text })
    page.drawText(value, { x: RIGHT - fonts.bold.widthOfTextAtSize(value, 10), y: y(cursor + 10), size: 10, font: fonts.bold, color: text })
    const barTop = cursor + 13
    page.drawRectangle({ x: LEFT, y: y(barTop + 4), width: WIDTH, height: 4, color: line })
    page.drawRectangle({ x: LEFT, y: y(barTop + 4), width: WIDTH * Math.max(0, Math.min(1, (score.level ?? 0) / score.max)), height: 4, color: green })
    cursor = barTop + 8
    if (score.justification) write(score.justification, fonts.regular, 8.5, muted)
    cursor += 2 * MM
  }

  const steps = input.analysis?.nextSteps ?? []
  if (steps.length) {
    cursor += 2 * MM
    write('SEUS PRÓXIMOS PASSOS', fonts.bold, 8.5, green)
    for (const step of steps) write(`•  ${step}`, fonts.regular, 9.5, text, 2 * MM)
  }
  if (input.review.comment?.trim()) {
    cursor += 3 * MM
    write('COMENTÁRIO DA PROFESSORA', fonts.bold, 8.5, green)
    write(input.review.comment.trim(), fonts.regular, 9.5)
  }

  if (marks.length) {
    cursor += 4 * MM
    write('MARCAS NA SUA REDAÇÃO (o número aparece na margem da folha)', fonts.bold, 8.5, green)
    cursor += 1 * MM
    marks.forEach((mark, index) => {
      const style = MARK_STYLE[mark.category as MarkCategoryKey]
      ensure(12 * MM)
      page.drawCircle({ x: LEFT + 2.2 * MM, y: y(cursor + 3.6), size: 2.2 * MM, borderColor: hexToRgb(style.stroke), borderWidth: 1 })
      const label = String(index + 1)
      page.drawText(label, { x: LEFT + 2.2 * MM - fonts.bold.widthOfTextAtSize(label, 7.5) / 2, y: y(cursor + 6), size: 7.5, font: fonts.bold, color: hexToRgb(style.stroke) })
      write(`${style.label} · linha ${mark.line}: "${markExcerpt(mark, input.transcription)}"`, fonts.bold, 9, text, 7 * MM)
      write(mark.comment, fonts.regular, 9, text, 7 * MM)
      if (mark.suggestion) write(`Sugestão: ${mark.suggestion}`, fonts.italic, 9, muted, 7 * MM)
      cursor += 1.5 * MM
    })
  }
}

/** Devolutiva: a folha escaneada com as marcas aprovadas e a página de comentários. */
export async function generateEssayFeedbackPdf(inputs: EssayFeedbackInput[]): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  pdf.setTitle(inputs.length === 1 ? `Devolutiva - ${inputs[0]!.studentName}` : 'Devolutivas de redação')
  pdf.setAuthor('Colégio Harmonia')
  const fonts: Fonts = {
    regular: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
    italic: await pdf.embedFont(StandardFonts.HelveticaOblique),
  }
  const logo = await pdf.embedPng(await readFile(join(process.cwd(), 'public', 'brand', 'harmonia-icon.png')))
  for (const input of inputs) {
    const marks = effectiveMarks(input.analysis, input.review)
    await drawSummaryPages(pdf, fonts, logo, input, marks)
    const sheet = await pdf.embedJpg(await markedSheetImage(input.image, input.transcription, marks, input.draft.lines))
    const page: PDFPage = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT])
    page.drawImage(sheet, { x: 0, y: 0, width: PAGE_WIDTH, height: PAGE_HEIGHT })
  }
  return pdf.save()
}
