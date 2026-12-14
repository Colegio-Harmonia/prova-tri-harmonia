import { createHash, randomBytes } from 'crypto'
import { execFile } from 'child_process'
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { dirname, join, resolve, sep } from 'path'
import { promisify } from 'util'
import { PDFDocument } from 'pdf-lib'
import sharp from 'sharp'
import { eq, ne } from 'drizzle-orm'
import { db } from '@/db/client'
import { essaySheets, essaySubmissions } from '@/db/schema'
import { inspectScanFile } from '@/lib/scan-ingest/scanFile'
import { createSheetTokenDigest, readSheetQrSigningKeys, verifyPageQrPayload } from '@/lib/scan-sheets/sheetQr'
import { ESSAY_SHEET_LAYOUT } from './essaySheetPdf'

const execFileAsync = promisify(execFile)
export const MAX_ESSAY_SCAN_PAGES = 80
/** Imagem guardada em ~200 dpi: suficiente para ler a letra e leve para a tela. */
const STORED_WIDTH = 1654

export class EssayScanConfigurationError extends Error {}

export type EssayScanPageResult = {
  page: number
  outcome: 'atribuida' | 'substituida' | 'ignorada_aprovada' | 'sem_qr' | 'qr_invalido' | 'folha_de_outra_proposta' | 'folha_nao_emitida'
  studentName?: string
  submissionId?: number
}

/** Diretório privado das redações escaneadas (fora do public/, sem link). */
export function essayScanDirectory(raw = process.env.ESSAY_SCAN_DIR) {
  if (!raw) throw new EssayScanConfigurationError('ESSAY_SCAN_DIR não está configurado neste ambiente.')
  return resolve(raw)
}

export function resolveEssayImagePath(key: string, root = essayScanDirectory()) {
  const path = resolve(root, key)
  if (!path.startsWith(root + sep)) throw new Error('Caminho de imagem inválido.')
  return path
}

async function renderPdfPage(pageBytes: Uint8Array) {
  const directory = await mkdtemp(join(tmpdir(), 'prova-tri-essay-'))
  try {
    const input = join(directory, 'page.pdf')
    await writeFile(input, pageBytes, { mode: 0o600 })
    await execFileAsync(process.env.PDFTOPPM_PATH || 'pdftoppm', ['-f', '1', '-l', '1', '-r', '300', '-png', '-singlefile', input, join(directory, 'page')], { maxBuffer: 1024 * 1024, timeout: 30_000 })
    return await readFile(join(directory, 'page.png'))
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

/** Uma imagem PNG sem perdas por página do arquivo enviado. */
export async function splitScanPages(bytes: Buffer): Promise<Buffer[]> {
  const inspection = await inspectScanFile(bytes)
  let images: Buffer[]
  if (inspection.mimeType === 'application/pdf') {
    const source = await PDFDocument.load(bytes)
    if (source.getPageCount() > MAX_ESSAY_SCAN_PAGES) throw new EssayScanConfigurationError(`O arquivo tem mais de ${MAX_ESSAY_SCAN_PAGES} páginas. Divida o lote.`)
    images = []
    for (const index of source.getPageIndices()) {
      const single = await PDFDocument.create()
      const [page] = await single.copyPages(source, [index])
      single.addPage(page!)
      images.push(await renderPdfPage(await single.save()))
    }
  } else {
    images = [bytes]
  }
  return Promise.all(images.map((image) => sharp(image, { failOn: 'none' }).rotate().flatten({ background: '#ffffff' }).resize({ width: 3000, height: 4200, fit: 'inside', withoutEnlargement: true }).png().toBuffer()))
}

type ReaderResult = { qrToken: string | null; qualityScore: number; markersFound: boolean; canonical: Buffer }

/** Mesmo leitor do cartão-resposta: endireita pelos 4 marcadores e lê o QR. */
async function readSheetPage(png: Buffer): Promise<ReaderResult> {
  const directory = await mkdtemp(join(tmpdir(), 'prova-tri-essay-omr-'))
  try {
    const input = join(directory, 'input.png')
    const output = join(directory, 'canonical.jpg')
    await writeFile(input, png, { mode: 0o600 })
    const python = process.env.OMR_PYTHON_BIN || join(process.cwd(), '.venv-omr', 'bin', 'python')
    const { stdout } = await execFileAsync(python, [join(process.cwd(), 'services', 'omr', 'read_ptr1.py'), '--input', input, '--output', output], { maxBuffer: 1024 * 1024, timeout: 20_000 })
    const result = JSON.parse(stdout.trim().split('\n').pop() ?? '{}') as { qrToken?: string | null; qualityScore?: number; exceptionCode?: string | null }
    return {
      qrToken: result.qrToken ?? null,
      qualityScore: result.qualityScore ?? 0,
      markersFound: result.exceptionCode !== 'MARKERS_MISSING' && result.exceptionCode !== 'OMR_NORMALIZATION_ERROR',
      canonical: await readFile(output),
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

async function storeImage(promptId: number, canonical: Buffer) {
  const jpeg = await sharp(canonical).resize({ width: STORED_WIDTH }).jpeg({ quality: 85 }).toBuffer()
  const key = `${promptId}/${randomBytes(12).toString('base64url')}.jpg`
  const path = resolveEssayImagePath(key)
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  await writeFile(path, jpeg, { mode: 0o600 })
  return { key, sha256: createHash('sha256').update(jpeg).digest('hex') }
}

/**
 * Importa um lote escaneado de uma proposta. Cada página vai para o aluno
 * pelo QR assinado; nada é atribuído por posição no arquivo. Página sem QR
 * válido é relatada e não grava nada.
 */
export async function importEssayScan(params: { promptId: number; bytes: Buffer; userId: number }): Promise<EssayScanPageResult[]> {
  essayScanDirectory()
  const signingKeys = readSheetQrSigningKeys()
  const pages = await splitScanPages(params.bytes)
  const results: EssayScanPageResult[] = []

  for (const [index, png] of pages.entries()) {
    const page = index + 1
    const reading = await readSheetPage(png)
    if (!reading.qrToken) { results.push({ page, outcome: 'sem_qr' }); continue }
    const payload = verifyPageQrPayload(reading.qrToken, signingKeys)
    if (!payload || payload.layoutVersion !== ESSAY_SHEET_LAYOUT || payload.pageNumber !== 1) { results.push({ page, outcome: 'qr_invalido' }); continue }
    const sheet = await db.query.essaySheets.findFirst({ where: eq(essaySheets.publicId, payload.publicId) })
    if (!sheet || sheet.essayPromptId !== params.promptId) { results.push({ page, outcome: 'folha_de_outra_proposta' }); continue }
    if (sheet.status !== 'emitida' || sheet.tokenDigest !== createSheetTokenDigest([reading.qrToken])) { results.push({ page, outcome: 'folha_nao_emitida', studentName: sheet.studentNameSnapshot }); continue }

    const existing = await db.query.essaySubmissions.findFirst({ where: eq(essaySubmissions.essaySheetId, sheet.id) })
    if (existing?.status === 'aprovada') { results.push({ page, outcome: 'ignorada_aprovada', studentName: sheet.studentNameSnapshot, submissionId: existing.id }); continue }

    const stored = await storeImage(params.promptId, reading.canonical)
    const values = { imageKey: stored.key, imageSha256: stored.sha256, qualityScore: reading.qualityScore, markersFound: reading.markersFound, status: 'importada' as const, transcription: null, analysis: null, teacherReview: null, importedBy: params.userId, updatedAt: new Date() }
    // Uma linha por folha, atômico: dois envios da mesma folha não colidem, e
    // uma correção aprovada nesse meio-tempo nunca é sobrescrita.
    const [row] = await db.insert(essaySubmissions).values({ ...values, essaySheetId: sheet.id, essayPromptId: params.promptId })
      .onConflictDoUpdate({ target: essaySubmissions.essaySheetId, set: values, setWhere: ne(essaySubmissions.status, 'aprovada') })
      .returning({ id: essaySubmissions.id })
    if (!row) {
      await unlink(resolveEssayImagePath(stored.key)).catch(() => undefined)
      results.push({ page, outcome: 'ignorada_aprovada', studentName: sheet.studentNameSnapshot, submissionId: existing?.id })
      continue
    }
    if (existing) {
      // A imagem antiga só sai daqui; quem a estiver processando descobre pela troca de imageKey (essayProcessing).
      await unlink(resolveEssayImagePath(existing.imageKey)).catch(() => undefined)
      results.push({ page, outcome: 'substituida', studentName: sheet.studentNameSnapshot, submissionId: row.id })
    } else {
      results.push({ page, outcome: 'atribuida', studentName: sheet.studentNameSnapshot, submissionId: row.id })
    }
  }
  return results
}
