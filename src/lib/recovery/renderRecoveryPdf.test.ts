import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PDFDocument } from 'pdf-lib'

const mocks = vi.hoisted(() => {
  class RecoveryError extends Error {
    constructor(message: string, readonly status = 400) { super(message) }
  }
  return {
    RecoveryError,
    exportDocPdfBytes: vi.fn(),
    printableExams: vi.fn(),
    markPrinted: vi.fn(),
    recreate: vi.fn(),
    sheet: vi.fn(),
  }
})

vi.mock('@/db/client', () => ({ db: {} }))
vi.mock('@/lib/docs/generateExamDocs', () => ({ generateExamDocs: vi.fn() }))
vi.mock('./aeeService', () => ({ sourceFingerprint: vi.fn() }))
vi.mock('@/lib/docs/exportPdf', () => ({ exportDocPdfBytes: mocks.exportDocPdfBytes }))
vi.mock('./recoverySheets', () => ({ recoverySheetPdf: mocks.sheet }))
vi.mock('./recoveryService', () => ({ RecoveryError: mocks.RecoveryError, printableExams: mocks.printableExams, markPrinted: mocks.markPrinted }))
vi.mock('./recoveryDocs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./recoveryDocs')>()),
  recreateRecoveryExamDocs: mocks.recreate,
}))

const { renderRecoveryPdf } = await import('./renderRecoveryPdf')
const { isDriveNotFound } = await import('./recoveryDocs')

async function pdfWithPages(count: number) {
  const doc = await PDFDocument.create()
  for (let index = 0; index < count; index++) doc.addPage([595, 842])
  return doc.save()
}

const round = { id: 37, classLabel: '7º Ano B', subject: 'Inglês', bimester: null, semester: 2 } as never
const viewer = { id: 2, role: 'direcao' }
const notFound = Object.assign(new Error('Request failed with status code 404'), { code: 404 })

describe('renderRecoveryPdf com Doc ausente no Drive', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    mocks.printableExams.mockResolvedValue([
      { examId: 979, studentName: 'Alice', classroomStudentId: 'a', studentEmail: null, provaDocId: 'ok-prova', gabaritoDocId: 'ok-gab' },
      { examId: 980, studentName: 'Bianca', classroomStudentId: 'b', studentEmail: null, provaDocId: 'gone-prova', gabaritoDocId: 'gone-gab' },
    ])
    mocks.sheet.mockResolvedValue(await pdfWithPages(1))
    mocks.recreate.mockResolvedValue({ provaDocId: 'new-prova', gabaritoDocId: 'new-gab' })
    const pdf = await pdfWithPages(2)
    mocks.exportDocPdfBytes.mockImplementation(async (docId: string) => {
      if (docId.startsWith('gone')) throw notFound
      return pdf
    })
  })

  it('recria os documentos da prova que sumiu e monta o PDF da sala com o Doc novo', async () => {
    const merged = await renderRecoveryPdf(round, viewer, 'prova')
    expect(mocks.recreate).toHaveBeenCalledTimes(1)
    expect(mocks.recreate).toHaveBeenCalledWith(980, round)
    expect(mocks.exportDocPdfBytes).toHaveBeenCalledWith('new-prova')
    expect(mocks.markPrinted).toHaveBeenCalledWith(round, viewer, [979, 980])
    // Cada aluno: 2 páginas de prova + cartão (1) + branco = 4
    expect((await PDFDocument.load(merged)).getPageCount()).toBe(8)
  })

  it('no gabarito exporta o gabarito recriado, sem cartão e sem marcar impresso', async () => {
    await renderRecoveryPdf(round, viewer, 'gabarito')
    expect(mocks.exportDocPdfBytes).toHaveBeenCalledWith('new-gab')
    expect(mocks.sheet).not.toHaveBeenCalled()
    expect(mocks.markPrinted).not.toHaveBeenCalled()
  })

  it('erro do Google que não é 404 não recria nada', async () => {
    const quota = Object.assign(new Error('backend'), { code: 503 })
    mocks.exportDocPdfBytes.mockRejectedValue(quota)
    await expect(renderRecoveryPdf(round, viewer, 'prova')).rejects.toBe(quota)
    expect(mocks.recreate).not.toHaveBeenCalled()
  })

  it('se não conseguir recriar, diz qual aluno ficou sem prova e não marca o lote como impresso', async () => {
    mocks.recreate.mockRejectedValue(new mocks.RecoveryError('a versão adaptada precisa ser aprovada de novo antes de recriar o documento', 409))
    const error = await renderRecoveryPdf(round, viewer, 'prova').catch(e => e)
    expect(error).toBeInstanceOf(mocks.RecoveryError)
    expect(error.status).toBe(502)
    expect(error.message).toContain('Bianca')
    expect(error.message).toContain('versão adaptada')
    expect(mocks.markPrinted).not.toHaveBeenCalled()
  })
})

describe('isDriveNotFound', () => {
  it('reconhece o 404 do googleapis nas formas em que ele chega', () => {
    expect(isDriveNotFound({ code: 404 })).toBe(true)
    expect(isDriveNotFound({ status: 404 })).toBe(true)
    expect(isDriveNotFound({ response: { status: 404 } })).toBe(true)
    expect(isDriveNotFound({ code: 403 })).toBe(false)
    expect(isDriveNotFound(undefined)).toBe(false)
  })
})
