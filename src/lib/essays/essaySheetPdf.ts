import { readFile } from 'fs/promises'
import { join } from 'path'
import QRCode from 'qrcode'
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import type { EssayPromptDraft } from './essayPromptDraft'

/** Layout da folha de escrita da redação: uma página, um QR, linhas numeradas. */
export const ESSAY_SHEET_LAYOUT = 'PTR1R'

const MM = 72 / 25.4
const PAGE_WIDTH = 210 * MM
const PAGE_HEIGHT = 297 * MM
const MARGIN = 12 * MM
const MARKER_SIZE = 7 * MM
const QR_SIZE = 34 * MM
const CONTENT_LEFT = 20 * MM
const CONTENT_RIGHT = PAGE_WIDTH - 20 * MM
const CONTENT_WIDTH = CONTENT_RIGHT - CONTENT_LEFT

const colors = {
  green: rgb(0, 0.525, 0.286),
  text: rgb(0.125, 0.145, 0.133),
  muted: rgb(0.35, 0.39, 0.36),
  border: rgb(0.79, 0.83, 0.80),
  line: rgb(0.62, 0.72, 0.82),
  margin: rgb(0.85, 0.55, 0.55),
  white: rgb(1, 1, 1),
}

/**
 * Geometria da área de escrita em milímetros da página A4. É a mesma no PDF e
 * na tela de correção: o scan endireitado pelos marcadores tem estas medidas.
 */
export function essayWritingGeometry(lines: number) {
  const linesTopMm = 66
  const linesBottomMm = 297 - 24
  const spacingMm = Math.min(10, (linesBottomMm - linesTopMm) / lines)
  return { linesTopMm, spacingMm, leftMm: 20, marginLineMm: 28, rightMm: 190, pageWidthMm: 210, pageHeightMm: 297 }
}

export type EssaySheetPdfInput = {
  draft: EssayPromptDraft
  gradeLabel: string
  bimester: number
  academicYear: number
  /** Um aluno por PDF; sem aluno, gera só a proposta para projetar ou imprimir à parte. */
  student?: { name: string; publicId: string; qrToken: string }
  includePrompt: boolean
  /** Folha de rascunho no mesmo formato, sem QR nem marcadores: o scanner a ignora. */
  includeDraft?: boolean
}

type Fonts = { regular: PDFFont; bold: PDFFont; italic: PDFFont }

const top = (fromTop: number, height = 0) => PAGE_HEIGHT - fromTop - height

/** Helvetica (WinAnsi) não tem todos os caracteres: troca o que não codifica. */
export function toWinAnsi(text: string, font: PDFFont): string {
  const normalized = text.replace(/\r/g, '').replace(/[‐-‒]/g, '-').replace(/ /g, ' ')
  let out = ''
  for (const char of normalized) {
    if (char === '\n') { out += char; continue }
    try { font.encodeText(char); out += char } catch { out += '?' }
  }
  return out
}

/** Quebra em linhas pela largura real da fonte, respeitando parágrafos. */
export function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const lines: string[] = []
  for (const paragraph of toWinAnsi(text, font).split('\n')) {
    const words = paragraph.split(/\s+/).filter(Boolean)
    if (!words.length) { lines.push(''); continue }
    let current = ''
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) { current = candidate; continue }
      if (current) lines.push(current)
      current = word
      while (font.widthOfTextAtSize(current, size) > maxWidth && current.length > 1) {
        let cut = current.length - 1
        while (cut > 1 && font.widthOfTextAtSize(current.slice(0, cut), size) > maxWidth) cut--
        lines.push(current.slice(0, cut))
        current = current.slice(cut)
      }
    }
    if (current) lines.push(current)
  }
  return lines
}

function drawFiducials(page: PDFPage) {
  for (const [x, y] of [[MARGIN, MARGIN], [PAGE_WIDTH - MARGIN - MARKER_SIZE, MARGIN], [MARGIN, PAGE_HEIGHT - MARGIN - MARKER_SIZE], [PAGE_WIDTH - MARGIN - MARKER_SIZE, PAGE_HEIGHT - MARGIN - MARKER_SIZE]]) {
    page.drawRectangle({ x: x!, y: y!, width: MARKER_SIZE, height: MARKER_SIZE, color: rgb(0, 0, 0) })
  }
}

async function qrPng(token: string) {
  const dataUrl = await QRCode.toDataURL(token, { errorCorrectionLevel: 'Q', margin: 4, width: 720 })
  return Uint8Array.from(Buffer.from(dataUrl.split(',')[1]!, 'base64'))
}

function drawBand(page: PDFPage, fonts: Fonts, logo: Awaited<ReturnType<PDFDocument['embedPng']>>, title: string, subtitle: string, width: number) {
  const bandTop = 14 * MM
  page.drawRectangle({ x: CONTENT_LEFT, y: top(bandTop, 16 * MM), width, height: 16 * MM, color: colors.green })
  page.drawRectangle({ x: CONTENT_LEFT + 3 * MM, y: top(bandTop + 2 * MM, 12 * MM), width: 12 * MM, height: 12 * MM, color: colors.white })
  page.drawImage(logo, { x: CONTENT_LEFT + 4 * MM, y: top(bandTop + 3 * MM, 10 * MM), width: 10 * MM, height: 10 * MM })
  page.drawText('COLÉGIO HARMONIA', { x: CONTENT_LEFT + 19 * MM, y: top(bandTop + 7 * MM), size: 12, font: fonts.bold, color: colors.white })
  page.drawText(toWinAnsi(title, fonts.regular), { x: CONTENT_LEFT + 19 * MM, y: top(bandTop + 12.5 * MM), size: 8.5, font: fonts.regular, color: colors.white })
  page.drawText(toWinAnsi(subtitle, fonts.regular), { x: CONTENT_LEFT, y: top(bandTop + 21 * MM), size: 8.5, font: fonts.regular, color: colors.muted })
}

/** Página(s) da proposta: tema, textos de apoio, comando e lembretes. Sem QR: não é lida pelo scanner. */
function drawPromptPages(pdf: PDFDocument, fonts: Fonts, logo: Awaited<ReturnType<PDFDocument['embedPng']>>, input: EssaySheetPdfInput) {
  const { draft } = input
  let page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT])
  drawBand(page, fonts, logo, `PROPOSTA DE REDAÇÃO · ${draft.genre.toUpperCase()}`, `${input.gradeLabel} · ${input.bimester}º bimestre de ${input.academicYear}`, CONTENT_WIDTH)
  let cursor = 42 * MM
  const bottom = PAGE_HEIGHT - 18 * MM

  const ensure = (height: number) => {
    if (cursor + height <= bottom) return
    page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT])
    page.drawText('Proposta de redação (continuação)', { x: CONTENT_LEFT, y: top(16 * MM), size: 8, font: fonts.regular, color: colors.muted })
    cursor = 24 * MM
  }
  const paragraph = (text: string, font: PDFFont, size: number, color = colors.text, indent = 0) => {
    const leading = size * 1.35
    for (const line of wrapText(text, font, size, CONTENT_WIDTH - indent)) {
      ensure(leading)
      page.drawText(line, { x: CONTENT_LEFT + indent, y: top(cursor + size), size, font, color })
      cursor += leading
    }
  }

  // Tema em caixa.
  const themeLines = wrapText(draft.theme, fonts.bold, 11, CONTENT_WIDTH - 8 * MM)
  const themeHeight = 9 * MM + themeLines.length * 11 * 1.35
  page.drawRectangle({ x: CONTENT_LEFT, y: top(cursor, themeHeight), width: CONTENT_WIDTH, height: themeHeight, borderColor: colors.text, borderWidth: 1 })
  page.drawText('TEMA', { x: CONTENT_LEFT + 4 * MM, y: top(cursor + 5.5 * MM), size: 7.5, font: fonts.bold, color: colors.text })
  themeLines.forEach((line, index) => page.drawText(line, { x: CONTENT_LEFT + 4 * MM, y: top(cursor + 7 * MM + (index + 1) * 11 * 1.35), size: 11, font: fonts.bold, color: colors.text }))
  cursor += themeHeight + 5 * MM

  for (const text of draft.motivatingTexts) {
    ensure(14 * MM)
    paragraph(`${text.label}${text.title ? ` · ${text.title}` : ''}`, fonts.bold, 9.5)
    cursor += 1 * MM
    paragraph(text.content, text.kind === 'imagem_descrita' ? fonts.italic : fonts.regular, 9.5)
    if (text.sourceNote) paragraph(text.origin === 'anexado' ? `Fonte: ${text.sourceNote}` : text.sourceNote, fonts.regular, 7.5, colors.muted)
    cursor += 4 * MM
  }

  ensure(14 * MM)
  paragraph('PROPOSTA', fonts.bold, 8)
  cursor += 1 * MM
  paragraph(draft.command, fonts.regular, 10)
  cursor += 2 * MM
  for (const item of draft.studentChecklist.filter((value) => value.trim())) paragraph(`•  ${item}`, fonts.regular, 8.5, colors.muted, 2 * MM)
}

/**
 * Folha de escrita (sempre sozinha numa página A4, com QR, marcadores e linhas
 * numeradas) ou folha de rascunho no mesmo formato, sem QR nem marcadores.
 */
async function drawWritingPage(pdf: PDFDocument, fonts: Fonts, logo: Awaited<ReturnType<PDFDocument['embedPng']>>, input: EssaySheetPdfInput, variant: 'escrita' | 'rascunho' = 'escrita') {
  const { draft, student } = input
  const isDraft = variant === 'rascunho'
  const page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT])
  if (!isDraft) drawFiducials(page)
  const headerWidth = CONTENT_WIDTH - QR_SIZE - 4 * MM
  drawBand(page, fonts, logo, `${isDraft ? 'FOLHA DE RASCUNHO' : 'FOLHA DE REDAÇÃO'} · ${draft.genre.toUpperCase()}`, `${input.gradeLabel} · ${input.bimester}º bimestre de ${input.academicYear}`, headerWidth)

  const qrX = CONTENT_RIGHT - QR_SIZE
  if (isDraft) {
    page.drawRectangle({ x: qrX, y: top(12 * MM, QR_SIZE), width: QR_SIZE, height: QR_SIZE, borderColor: colors.muted, borderWidth: 1.2 })
    page.drawText('RASCUNHO', { x: qrX + QR_SIZE / 2 - fonts.bold.widthOfTextAtSize('RASCUNHO', 13) / 2, y: top(12 * MM + QR_SIZE / 2 - 1 * MM), size: 13, font: fonts.bold, color: colors.muted })
    page.drawText('não é corrigido', { x: qrX + QR_SIZE / 2 - fonts.regular.widthOfTextAtSize('não é corrigido', 8) / 2, y: top(12 * MM + QR_SIZE / 2 + 5 * MM), size: 8, font: fonts.regular, color: colors.muted })
  } else if (student) {
    const image = await pdf.embedPng(await qrPng(student.qrToken))
    page.drawImage(image, { x: qrX, y: top(12 * MM, QR_SIZE), width: QR_SIZE, height: QR_SIZE })
    page.drawText(`Layout ${ESSAY_SHEET_LAYOUT} · não cubra o QR`, { x: qrX + 2 * MM, y: top(12 * MM + QR_SIZE + 3 * MM), size: 6.5, font: fonts.regular, color: colors.muted })
  } else {
    page.drawRectangle({ x: qrX, y: top(12 * MM, QR_SIZE), width: QR_SIZE, height: QR_SIZE, borderColor: colors.border, borderWidth: 1, borderDashArray: [3, 3] })
    page.drawText('QR do aluno', { x: qrX + 9 * MM, y: top(12 * MM + QR_SIZE / 2), size: 8, font: fonts.regular, color: colors.muted })
  }

  page.drawText('ALUNO(A)', { x: CONTENT_LEFT, y: top(43 * MM), size: 7, font: fonts.bold, color: colors.muted })
  const studentName = student ? toWinAnsi(student.name, fonts.regular) : '______________________________________'
  page.drawText(studentName, { x: CONTENT_LEFT, y: top(48 * MM), size: 10, font: fonts.regular, color: colors.text })
  const themeLine = wrapText(`Tema: ${draft.theme}`, fonts.italic, 8.5, headerWidth)
  themeLine.slice(0, 2).forEach((line, index) => page.drawText(line + (index === 1 && themeLine.length > 2 ? '…' : ''), { x: CONTENT_LEFT, y: top(54 * MM + index * 4 * MM), size: 8.5, font: fonts.italic, color: colors.text }))

  // Área de escrita: ocupa o resto da página com espaçamento maior para turmas mais novas.
  const geometry = essayWritingGeometry(draft.lines)
  const linesTop = geometry.linesTopMm * MM
  const spacing = geometry.spacingMm * MM
  const numberWidth = (geometry.marginLineMm - geometry.leftMm) * MM
  for (let index = 0; index < draft.lines; index++) {
    const y = top(linesTop + (index + 1) * spacing)
    page.drawLine({ start: { x: CONTENT_LEFT, y }, end: { x: CONTENT_RIGHT, y }, thickness: 0.5, color: colors.line })
    const label = String(index + 1)
    page.drawText(label, { x: CONTENT_LEFT + numberWidth - 1.5 * MM - fonts.regular.widthOfTextAtSize(label, 7), y: y + 1.5 * MM, size: 7, font: fonts.regular, color: colors.muted })
  }
  const marginX = CONTENT_LEFT + numberWidth
  page.drawLine({ start: { x: marginX, y: top(linesTop) }, end: { x: marginX, y: top(linesTop + draft.lines * spacing) }, thickness: 0.8, color: colors.margin })

  const footer = isDraft
    ? 'Rascunho: use à vontade. Só a folha de redação, com QR, é escaneada e corrigida.'
    : `Use caneta azul ou preta e escreva só nas linhas. Mínimo de ${draft.minimumLines} linhas. Rascunho em folha separada não é corrigido.`
  page.drawText(toWinAnsi(footer, fonts.regular), { x: CONTENT_LEFT, y: top(PAGE_HEIGHT - 20 * MM), size: 7, font: fonts.regular, color: colors.muted })
}

/** PDF de um aluno (proposta e rascunho opcionais + folha de escrita) ou só da proposta. */
export async function generateEssaySheetPdf(input: EssaySheetPdfInput): Promise<Uint8Array> {
  const [logoBytes, pdf] = await Promise.all([readFile(join(process.cwd(), 'public', 'brand', 'harmonia-icon.png')), PDFDocument.create()])
  const fonts: Fonts = {
    regular: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
    italic: await pdf.embedFont(StandardFonts.HelveticaOblique),
  }
  const logo = await pdf.embedPng(logoBytes)
  pdf.setTitle(input.student ? 'Redação - Colégio Harmonia' : 'Proposta de redação - Colégio Harmonia')
  pdf.setAuthor('Colégio Harmonia')
  pdf.setCreationDate(new Date())

  if (input.includePrompt || !input.student) drawPromptPages(pdf, fonts, logo, input)
  if (input.student) {
    // Ordem: proposta, rascunho, folha de redação. Nenhuma página em branco.
    if (input.includeDraft ?? true) await drawWritingPage(pdf, fonts, logo, input, 'rascunho')
    await drawWritingPage(pdf, fonts, logo, input, 'escrita')
  }
  return pdf.save()
}
