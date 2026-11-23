import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import planning2026 from './__fixtures__/lpPlanning2026.json'
import { buildAnalysisInstruction, markQuote, scoredCriteria, validateAnalysis } from './essayAnalysis'
import { effectiveMarks, gradeTeacherReview, teacherReviewSchema } from './essayGrading'
import type { EssayPromptDraft } from './essayPromptDraft'
import { buildEssayRubric, type EssaySegment, type PlannedEssayUnit } from './essayRubric'
import { essayWritingGeometry } from './essaySheetPdf'
import { alignLineToInk, alignTranscriptionToInk, cropWritingArea, inkSegments, inkThreshold, lineText, mergeTinyRuns, normalizeTranscription, renumberByInk, respaceLine, splitRunsIntoWords, type EssayTranscription } from './essayTranscription'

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

describe('alinhamento pela tinta', () => {
  const words = [{ t: 'Em', x0: 0.02, x1: 0.08 }, { t: 'primeiro', x0: 0.09, x1: 0.2 }, { t: 'lugar', x0: 0.21, x1: 0.3 }]

  it('um bloco de tinta por palavra: cada palavra vai para o seu bloco', () => {
    const ink = new Array(1000).fill(0)
    for (const [a, b] of [[100, 180], [230, 420], [470, 600]]) for (let x = a; x <= b; x++) ink[x] = 5
    const aligned = alignLineToInk(words, ink, 7.9)
    expect(aligned.map((word) => [Math.round(word.x0 * 1000), Math.round(word.x1 * 1000)])).toEqual([[100, 181], [230, 421], [470, 601]])
  })

  it('blocos diferentes do número de palavras: reescala para o trecho de tinta', () => {
    const ink = new Array(1000).fill(0)
    for (let x = 100; x <= 700; x++) ink[x] = 5
    const aligned = alignLineToInk(words, ink, 7.9)
    expect(aligned[0]!.x0).toBeCloseTo(0.1)
    expect(aligned.at(-1)!.x1).toBeCloseTo(0.701, 2)
  })

  it('separa palavras por espaço maior que o vão entre letras', () => {
    const ink = new Array(200).fill(0)
    for (const x of [10, 11, 14, 15, 40, 41]) ink[x] = 1
    expect(inkSegments(ink, 12, 2)).toEqual([[10, 15], [40, 41]])
  })

  it('alinha a partir da imagem do recorte', async () => {
    const geometry = essayWritingGeometry(25)
    const width = 1276
    const pxPerMm = width / (geometry.rightMm - geometry.marginLineMm)
    const lineHeight = Math.round(geometry.spacingMm * pxPerMm)
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${lineHeight * 25}"><rect width="100%" height="100%" fill="#fff"/><rect x="100" y="${lineHeight * 0.4}" width="80" height="${lineHeight * 0.4}" fill="#1d3a8a"/><rect x="300" y="${lineHeight * 0.4}" width="200" height="${lineHeight * 0.4}" fill="#1d3a8a"/></svg>`
    const image = await sharp(Buffer.from(svg)).jpeg().toBuffer()
    const base = { legible: true, lines: [{ number: 1, words: [{ t: 'Oi', x0: 0.05, x1: 0.1 }, { t: 'mundo', x0: 0.15, x1: 0.3 }] }, ...Array.from({ length: 24 }, (_, i) => ({ number: i + 2, words: [] }))] }
    const aligned = await alignTranscriptionToInk(image, base, 25)
    expect(Math.round(aligned.lines[0]!.words[0]!.x0 * width)).toBeGreaterThanOrEqual(98)
    expect(Math.round(aligned.lines[0]!.words[1]!.x1 * width)).toBeLessThanOrEqual(503)
    expect(Math.round(aligned.lines[0]!.words[1]!.x0 * width)).toBeGreaterThanOrEqual(298)
  })
})

describe('numeração pela tinta', () => {
  const lines = [
    { number: 1, words: [{ t: 'Título', x0: 0.1, x1: 0.3 }] },
    { number: 2, words: [{ t: 'Primeiro', x0: 0.02, x1: 0.2 }] },
    { number: 3, words: [{ t: 'Segundo', x0: 0.02, x1: 0.2 }] },
    { number: 4, words: [] },
  ]

  it('linha pulada pelo aluno: o texto desce para as pautas que têm tinta', () => {
    const result = renumberByInk(lines, [1, 3, 4])
    expect(result.matched).toBe(true)
    expect(result.lines.map((line) => line.words.map((word) => word.t).join(' '))).toEqual(['Título', '', 'Primeiro', 'Segundo'])
  })

  it('contagem diferente: mantém a numeração da IA e avisa', () => {
    const result = renumberByInk(lines, [1, 3])
    expect(result.matched).toBe(false)
    expect(result.lines).toBe(lines)
  })
})

describe('limite de tinta pelo papel', () => {
  it('papel branco aceita caneta clara; papel acinzentado sobe o limite junto', () => {
    expect(inkThreshold(Buffer.alloc(3000, 250))).toBe(175)
    expect(inkThreshold(Buffer.alloc(3000, 225))).toBe(150)
    expect(inkThreshold(Buffer.alloc(3000, 255))).toBe(180)
  })
})

describe('divisão da linha nos maiores vãos', () => {
  it('cursiva com vãos dentro da palavra: escolhe os N−1 maiores, guiado pela IA', () => {
    // "Portanto, passo": vão de 4 px dentro de "Portanto", vão de 25 px entre as palavras.
    const runs: Array<[number, number]> = [[0, 40], [44, 90], [115, 160], [166, 200]]
    expect(splitRunsIntoWords(runs, [100], 8)).toEqual([[0, 90], [115, 200]])
  })

  it('a dica da IA desempata vãos parecidos', () => {
    const runs: Array<[number, number]> = [[0, 40], [60, 100], [120, 160]]
    expect(splitRunsIntoWords(runs, [110], 8)).toEqual([[0, 100], [120, 160]])
    expect(splitRunsIntoWords(runs, [50], 8)).toEqual([[0, 40], [60, 160]])
  })

  it('menos vãos que separações: devolve null para usar a escala', () => {
    expect(splitRunsIntoWords([[0, 100]], [50], 8)).toBeNull()
  })

  it('acento solto não vira palavra', () => {
    expect(mergeTinyRuns([[0, 40], [52, 53], [70, 120]], 7)).toEqual([[0, 53], [70, 120]])
  })

  it('linha inteira: posições saem dos vãos reais', () => {
    const ink = new Array(400).fill(0)
    for (const [a, b] of [[10, 60], [64, 110], [140, 200], [230, 300]]) for (let x = a; x <= b; x++) ink[x] = 3
    const words = [{ t: 'Portanto,', x0: 0.02, x1: 0.2 }, { t: 'passo', x0: 0.22, x1: 0.4 }, { t: 'dizer', x0: 0.45, x1: 0.6 }]
    const aligned = alignLineToInk(words, ink, 8)
    expect(aligned.map((word) => [Math.round(word.x0 * 400), Math.round(word.x1 * 400)])).toEqual([[10, 111], [140, 201], [230, 301]])
  })
})
