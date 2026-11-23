import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { PDFDocument } from 'pdf-lib'
import { feedbackScores, generateEssayFeedbackPdf, markExcerpt, markedSheetImage } from './essayFeedbackPdf'
import type { EssayAnalysis } from './essayAnalysis'
import type { TeacherReview } from './essayGrading'
import { buildEssayRubric } from './essayRubric'
import type { EssayTranscription } from './essayTranscription'

const rubric = buildEssayRubric({ segment: 'ensino-medio', gradeYear: 3, bimester: 2, units: [] })
const transcription: EssayTranscription = {
  legible: true, model: 'teste',
  lines: [{ number: 1, words: [{ t: 'Concerteza', x0: 0.05, x1: 0.2 }, { t: 'sim', x0: 0.22, x1: 0.3 }] }, ...Array.from({ length: 29 }, (_, i) => ({ number: i + 2, words: [] }))],
}
const analysis: EssayAnalysis = {
  marks: [
    { id: 'ia-0', category: 'ortografia', criterion: 'C1', line: 1, wordStart: 0, wordEnd: 0, comment: 'Locução: com certeza.', suggestion: 'Com certeza', source: 'ia' },
    { id: 'ia-1', category: 'conectivo', criterion: 'C4', line: 1, wordStart: 1, wordEnd: 1, comment: 'Removida pelo professor.', source: 'ia' },
  ],
  scores: [{ criterion: 'C1', level: 120, justification: 'Desvios de grafia (L1).' }],
  summary: 'ok', nextSteps: ['Revise locuções (L1).', 'Desenvolva o segundo argumento.'], flags: [],
}
const review: TeacherReview = { markDecisions: { 'ia-1': 'removida' }, manualMarks: [], levels: { C1: 120, C2: 160, C3: 160, C4: 160, C5: 200 }, comment: 'Bom começo!' }

describe('devolutiva', () => {
  it('trecho e níveis com a justificativa da IA', () => {
    expect(markExcerpt(analysis.marks[0]!, transcription)).toBe('Concerteza')
    const scores = feedbackScores(rubric, review, analysis)
    expect(scores.map((score) => [score.id, score.level, score.max])).toEqual([['C1', 120, 200], ['C2', 160, 200], ['C3', 160, 200], ['C4', 160, 200], ['C5', 200, 200]])
    expect(scores[0]!.justification).toContain('L1')
  })

  it('desenha as marcas sobre a folha sem mudar o tamanho', async () => {
    const page = await sharp({ create: { width: 1654, height: 2339, channels: 3, background: '#ffffff' } }).jpeg().toBuffer()
    const marked = await markedSheetImage(page, transcription, analysis.marks.slice(0, 1), 30)
    const meta = await sharp(marked).metadata()
    expect([meta.width, meta.height]).toEqual([1654, 2339])
    const stats = await sharp(marked).stats()
    expect(stats.channels[1]!.min).toBeLessThan(250)
  })

  it('PDF: página de comentários + folha marcada por aluno, só com marcas mantidas', async () => {
    const image = await sharp({ create: { width: 1654, height: 2339, channels: 3, background: '#ffffff' } }).jpeg().toBuffer()
    const input = { studentName: 'Aluno Fictício', gradeLabel: '3ª série', bimester: 2, academicYear: 2026, draft: { genre: 'Dissertativo-argumentativo', theme: 'Tema', command: 'Escreva.', motivatingTexts: [], studentChecklist: [], lines: 30, minimumLines: 8 }, rubric, transcription, analysis, review, finalGrade: 8, image }
    const pdf = await PDFDocument.load(await generateEssayFeedbackPdf([input, { ...input, studentName: 'Outro Aluno' }]))
    expect(pdf.getPageCount()).toBe(4)
  })
})
