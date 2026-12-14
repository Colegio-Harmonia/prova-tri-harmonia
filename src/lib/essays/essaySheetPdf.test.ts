import { describe, expect, it } from 'vitest'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import type { EssayPromptDraft } from './essayPromptDraft'
import { generateEssaySheetPdf, toWinAnsi, wrapText } from './essaySheetPdf'

const A4 = [595.28, 841.89]
const draft: EssayPromptDraft = {
  genre: 'Artigo de opinião',
  theme: 'O uso do celular durante as aulas',
  command: 'Escreva um artigo de opinião para o jornal da escola defendendo seu ponto de vista.',
  motivatingTexts: [
    { label: 'Texto I', kind: 'texto', origin: 'anexado', title: 'Notícia', content: 'Escolas discutem regras para o celular em sala. → Alunos opinam “com emoção” 📱.', sourceNote: 'Jornal da Cidade, 10/11/2026' },
    { label: 'Texto II', kind: 'imagem_descrita', origin: 'professor', title: 'Cena', content: 'Uma sala com alunos olhando para o quadro.', sourceNote: 'Texto elaborado pela professora' },
  ],
  studentChecklist: ['Deixe clara sua opinião.'],
  lines: 25,
  minimumLines: 10,
}

async function pageSizes(bytes: Uint8Array) {
  const pdf = await PDFDocument.load(bytes)
  return pdf.getPages().map((page) => [Math.round(page.getWidth() * 100) / 100, Math.round(page.getHeight() * 100) / 100])
}

describe('generateEssaySheetPdf', () => {
  const student = { name: 'Ana Beatriz Souza', publicId: 'abcdefghijklmnopqrstuvwx', qrToken: 'PTR1.abcdefghijklmnopqrstuvwx.1.PTR1R.k1.assinatura' }

  it('proposta + rascunho + folha de escrita, tudo em A4 e sem página em branco', async () => {
    const sizes = await pageSizes(await generateEssaySheetPdf({ draft, gradeLabel: '9º ano', bimester: 4, academicYear: 2026, includePrompt: true, student }))
    expect(sizes).toHaveLength(3)
    for (const size of sizes) expect(size).toEqual(A4)
  })

  it('sem a proposta: rascunho + folha; sem rascunho também: só a folha', async () => {
    expect(await pageSizes(await generateEssaySheetPdf({ draft, gradeLabel: '9º ano', bimester: 4, academicYear: 2026, includePrompt: false, student }))).toHaveLength(2)
    expect(await pageSizes(await generateEssaySheetPdf({ draft, gradeLabel: '9º ano', bimester: 4, academicYear: 2026, includePrompt: false, includeDraft: false, student }))).toHaveLength(1)
  })

  it('só a proposta quando não há aluno', async () => {
    expect(await pageSizes(await generateEssaySheetPdf({ draft, gradeLabel: '9º ano', bimester: 4, academicYear: 2026, includePrompt: true }))).toHaveLength(1)
  })

  it('proposta longa continua em outra página, seguida de rascunho e folha', async () => {
    const long = { ...draft, motivatingTexts: draft.motivatingTexts.map((text) => ({ ...text, content: `${text.content} `.repeat(40) })) }
    const sizes = await pageSizes(await generateEssaySheetPdf({ draft: long, gradeLabel: '9º ano', bimester: 4, academicYear: 2026, includePrompt: true, student }))
    expect(sizes.length).toBe(4)
  })
})

describe('texto na fonte do PDF', () => {
  it('troca caracteres fora do WinAnsi e quebra pela largura', async () => {
    const pdf = await PDFDocument.create()
    const font = await pdf.embedFont(StandardFonts.Helvetica)
    expect(toWinAnsi('ação “ok” → 📱', font)).toBe('ação “ok” ? ?')
    const lines = wrapText('palavra '.repeat(60), font, 10, 200)
    expect(lines.length).toBeGreaterThan(5)
    for (const line of lines) expect(font.widthOfTextAtSize(line, 10)).toBeLessThanOrEqual(200)
  })
})
