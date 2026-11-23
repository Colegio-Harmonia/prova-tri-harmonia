import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import planning2026 from './__fixtures__/lpPlanning2026.json'
import { buildAnalysisInstruction, markQuote, scoredCriteria, validateAnalysis } from './essayAnalysis'
import { effectiveMarks, gradeTeacherReview, teacherReviewSchema } from './essayGrading'
import type { EssayPromptDraft } from './essayPromptDraft'
import { buildEssayRubric, type EssaySegment, type PlannedEssayUnit } from './essayRubric'
import { essayWritingGeometry } from './essaySheetPdf'
import { cropWritingArea, lineText, normalizeTranscription, respaceLine, type EssayTranscription } from './essayTranscription'

type FixtureUnit = PlannedEssayUnit & { segment: EssaySegment; gradeYear: number }
const units = (planning2026.units as FixtureUnit[]).filter((unit) => unit.segment === 'anos-finais' && unit.gradeYear === 9)
const rubric = buildEssayRubric({ segment: 'anos-finais', gradeYear: 9, bimester: 4, units })
const enem = buildEssayRubric({ segment: 'ensino-medio', gradeYear: 3, bimester: 2, units: [] })
const draft: EssayPromptDraft = { genre: 'Artigo de opinião', theme: 'Celular na escola', command: 'Escreva um artigo de opinião para o jornal da escola.', motivatingTexts: [], studentChecklist: [], lines: 25, minimumLines: 10 }

const transcription: EssayTranscription = {
  legible: true,
  model: 'teste',
  lines: [
    { number: 1, words: [{ t: 'Concerteza', x0: 0.05, x1: 0.2 }, { t: 'o', x0: 0.21, x1: 0.23 }, { t: 'celular', x0: 0.24, x1: 0.36 }] },
    { number: 2, words: [{ t: 'Além', x0: 0.02, x1: 0.1 }, { t: 'disso,', x0: 0.11, x1: 0.2 }] },
    ...Array.from({ length: 23 }, (_, index) => ({ number: index + 3, words: [] })),
  ],
}

describe('transcrição', () => {
  it('normaliza: preenche 1..N, descarta linha fora da folha e ordena por posição', () => {
    const result = normalizeTranscription({ legible: true, lines: [
      { number: 2, words: [{ t: 'b', x0: 0.5, x1: 0.6 }, { t: 'a', x0: 0.1, x1: 0.2 }] },
      { number: 40, words: [{ t: 'x', x0: 0, x1: 1 }] },
      { number: 1, words: [{ t: ' ', x0: 0, x1: 0.1 }, { t: 'oi', x0: 0.3, x1: 0.2 }] },
    ] }, 3)
    expect(result.lines.map(lineText)).toEqual(['oi', 'a b', ''])
    expect(result.lines[0]!.words[0]!.x1).toBeGreaterThan(result.lines[0]!.words[0]!.x0)
  })

  it('linha editada pelo professor ganha posições dentro do trecho antigo', () => {
    const line = respaceLine(transcription.lines[0]!, 'Com certeza o celular')
    expect(line.words.map((word) => word.t)).toEqual(['Com', 'certeza', 'o', 'celular'])
    expect(line.words[0]!.x0).toBeCloseTo(0.05)
    expect(line.words.at(-1)!.x1).toBeLessThanOrEqual(0.36)
  })

  it('recorta só a área das linhas da página A4', async () => {
    const page = await sharp({ create: { width: 1654, height: 2339, channels: 3, background: '#ffffff' } }).jpeg().toBuffer()
    const crop = await sharp(await cropWritingArea(page, 25)).metadata()
    const geometry = essayWritingGeometry(25)
    expect(crop.width).toBe(Math.round((geometry.rightMm - geometry.marginLineMm) * 1654 / 210))
    expect(crop.height!).toBeLessThan(2339 * 0.75)
  })
})

describe('análise', () => {
  const ok = {
    summary: 'Texto com posição clara e alguns desvios.',
    nextSteps: ['Revise "com certeza" (L1).', 'Varie os conectivos.'],
    flags: [],
    marks: [
      { category: 'ortografia' as const, criterion: 'norma_padrao', line: 1, wordStart: 0, wordEnd: 0, comment: 'Locução: "com certeza".' },
      { category: 'conectivo' as const, criterion: 'coesao', line: 2, wordStart: 0, wordEnd: 1, comment: 'Bom conectivo aditivo.' },
    ],
    scores: scoredCriteria(rubric).map((criterion) => ({ criterion: criterion.id, level: 3, justification: 'Adequado ao ano (L1-L2).' })),
  }

  it('aceita marcas e níveis válidos', () => {
    const result = validateAnalysis(ok, { rubric, draft, gradeLabel: '9º ano', transcription })
    expect(result.issues).toEqual([])
    expect(result.value.marks.map((mark) => mark.id)).toEqual(['ia-0', 'ia-1'])
    expect(markQuote(result.value.marks[1]!, transcription)).toBe('Além disso,')
  })

  it('recusa palavra inexistente, critério desconhecido e nível fora da escala', () => {
    const bad = {
      ...ok,
      marks: [{ ...ok.marks[0]!, wordEnd: 9 }, { ...ok.marks[1]!, criterion: 'C9' }],
      scores: [{ ...ok.scores[0]!, level: 7 }],
    }
    const issues = validateAnalysis(bad, { rubric, draft, gradeLabel: '9º ano', transcription }).issues.join(' ')
    expect(issues).toContain('palavras inexistentes')
    expect(issues).toContain('C9')
    expect(issues).toContain('Nível 7')
    expect(issues).toContain('Falta o nível')
  })

  it('ENEM usa C1 a C5 com níveis de 40 em 40', () => {
    expect(scoredCriteria(enem).map((criterion) => criterion.id)).toEqual(['C1', 'C2', 'C3', 'C4', 'C5'])
    expect(buildAnalysisInstruction({ rubric: enem, draft: { ...draft, genre: 'Dissertativo-argumentativo' }, gradeLabel: '3ª série', transcription })).toContain('intervencao')
  })
})

describe('correção do professor', () => {
  const analysis = { marks: [{ id: 'ia-0', category: 'ortografia' as const, criterion: 'norma_padrao', line: 1, wordStart: 0, wordEnd: 0, comment: 'x', source: 'ia' as const }], scores: [], summary: '', nextSteps: [], flags: [] }

  it('marca removida some e marca do professor entra', () => {
    const review = teacherReviewSchema.parse({ markDecisions: { 'ia-0': 'removida' }, manualMarks: [{ id: 'prof-1', category: 'argumento', criterion: 'desenvolvimento', line: 2, wordStart: 0, wordEnd: 1, comment: 'Boa transição.', source: 'professor' }], levels: {} })
    expect(effectiveMarks(analysis, review).map((mark) => mark.id)).toEqual(['prof-1'])
  })

  it('nota só com todos os níveis válidos', () => {
    const levels = Object.fromEntries(scoredCriteria(rubric).map((criterion) => [criterion.id, 3]))
    expect(gradeTeacherReview(rubric, { markDecisions: {}, manualMarks: [], levels }).grade).toBe(7.5)
    expect(gradeTeacherReview(rubric, { markDecisions: {}, manualMarks: [], levels: { ...levels, coesao: 9 } }).missing).toEqual(['Coesão'])
    expect(gradeTeacherReview(enem, { markDecisions: {}, manualMarks: [], levels: { C1: 160, C2: 160, C3: 120, C4: 160, C5: 200 } }).grade).toBe(8)
  })
})
