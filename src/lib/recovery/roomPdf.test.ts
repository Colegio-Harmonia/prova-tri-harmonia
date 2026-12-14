import { describe, expect, it } from 'vitest'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { buildRoomPdf, fitStamp } from './roomPdf'

describe('fitStamp', () => {
  const available = 595 - 48
  const font = async () => (await PDFDocument.create()).embedFont(StandardFonts.HelveticaBold)

  it('mantém o carimbo curto em 8 pt', async () => {
    const stamp = fitStamp(await font(), { name: 'Ana', header: '7º ano A · Matemática', page: 'pág. 1/3' }, available)
    expect(stamp).toEqual({ text: 'Ana · 7º ano A · Matemática · pág. 1/3', size: 8 })
  })

  it('reduz a fonte para nome e turma longos caberem sem cortar o nome (caso real do lote 9)', async () => {
    const f = await font()
    const parts = {
      name: 'Yasmin Gabrielly Soares Dos Santos Gabrielly Soares Dos Santos',
      header: 'Língua Inglesa - 1º Ano Ensino Médio - 26 · 1º Ano Ensino Médio - 26 · Inglês · 2º semestre',
      page: 'pág. 1/8',
    }
    const stamp = fitStamp(f, parts, available)
    expect(stamp.size).toBeLessThan(8)
    expect(stamp.size).toBeGreaterThanOrEqual(5.5)
    expect(stamp.text).toBe(`${parts.name} · ${parts.header} · pág. 1/8`)
    expect(f.widthOfTextAtSize(stamp.text, stamp.size)).toBeLessThanOrEqual(available)
  })

  it('no limite mínimo encurta só a turma, mantendo nome e página', async () => {
    const f = await font()
    const stamp = fitStamp(f, { name: 'Maria Eduarda Albuquerque', header: 'Turma '.repeat(60).trim(), page: 'pág. 2/5' }, available)
    expect(stamp.size).toBe(5.5)
    expect(stamp.text.startsWith('Maria Eduarda Albuquerque · Turma')).toBe(true)
    expect(stamp.text).toContain('…')
    expect(stamp.text.endsWith(' · pág. 2/5')).toBe(true)
    expect(f.widthOfTextAtSize(stamp.text, stamp.size)).toBeLessThanOrEqual(available)
  })
})

async function pdfWithPages(count: number) {
  const doc = await PDFDocument.create()
  for (let index = 0; index < count; index++) doc.addPage([595, 842])
  return doc.save()
}

describe('buildRoomPdf', () => {
  it('junta as provas na ordem recebida e começa cada aluno numa folha nova em frente e verso', async () => {
    const merged = await buildRoomPdf([
      { studentName: 'Ana Júlia', pdf: await pdfWithPages(3) },
      { studentName: 'Bruno', pdf: await pdfWithPages(2) },
    ], { header: '7º ano A · Matemática' })
    const doc = await PDFDocument.load(merged)
    // 3 + 1 em branco + 2
    expect(doc.getPageCount()).toBe(6)
  })

  it('intercala o cartão-resposta depois da prova de cada aluno, em folha nova', async () => {
    const merged = await buildRoomPdf([
      { studentName: 'Ana', pdf: await pdfWithPages(3), appendix: await pdfWithPages(1) },
      { studentName: 'Bruno', pdf: await pdfWithPages(2), appendix: await pdfWithPages(2) },
    ], { header: 'Turma' })
    // Ana: 3 + branco + cartão 1 + branco = 6; Bruno: 2 + cartão 2 = 4
    expect((await PDFDocument.load(merged)).getPageCount()).toBe(10)
  })

  it('sem frente e verso não insere página em branco e aceita nome fora do WinAnsi', async () => {
    const merged = await buildRoomPdf([{ studentName: 'Łukasz Nguyễn', pdf: await pdfWithPages(3) }], { header: 'Turma', duplex: false })
    expect((await PDFDocument.load(merged)).getPageCount()).toBe(3)
  })
})
