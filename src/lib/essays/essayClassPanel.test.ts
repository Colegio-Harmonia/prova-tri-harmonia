import { describe, expect, it, vi } from 'vitest'

vi.mock('@/db/client', () => ({ db: {} }))

import { computeClassPanel, type ClassPanelRow } from './essayClassPanel'
import { essayCourseWorkTitle } from './essayClassroom'
import { buildEssayRubric } from './essayRubric'
import type { EssayTranscription } from './essayTranscription'

const rubric = buildEssayRubric({ segment: 'ensino-medio', gradeYear: 3, bimester: 2, units: [] })
const transcription = (word: string): EssayTranscription => ({ legible: true, model: 't', lines: [{ number: 1, words: [{ t: word, x0: 0.1, x1: 0.2 }, { t: 'fim', x0: 0.3, x1: 0.4 }] }] })
function row(id: number, name: string, status: string, grade: number | null, word: string, removed = false): ClassPanelRow {
  const levels = { C1: 120, C2: 160, C3: 160, C4: 120, C5: grade === null ? 0 : 200 }
  return {
    submissionId: id, studentName: name, status, finalGrade: grade, gradeReturnedAt: id === 1 ? new Date() : null, levels,
    transcription: transcription(word),
    analysis: { marks: [{ id: 'ia-0', category: 'ortografia', criterion: 'C1', line: 1, wordStart: 0, wordEnd: 0, comment: 'x', source: 'ia' }], scores: [], summary: '', nextSteps: [], flags: [] },
    review: { markDecisions: removed ? { 'ia-0': 'removida' } : {}, manualMarks: [], levels },
  }
}

describe('painel da turma', () => {
  it('médias só com aprovadas; erro repetido aparece quando 2 alunos têm o mesmo trecho', () => {
    const panel = computeClassPanel(rubric, [
      row(1, 'Ana', 'aprovada', 7.6, 'Concerteza,'),
      row(2, 'Bruno', 'aprovada', 6.4, 'concerteza'),
      row(3, 'Caio', 'aprovada', 8, 'agente', true),
      row(4, 'Duda', 'analisada', null, 'agente'),
    ])
    expect(panel.totals).toEqual({ received: 4, approved: 3, returned: 1 })
    expect(panel.grade).toEqual({ average: 7.3, min: 6.4, max: 8 })
    expect(panel.criteria.find((item) => item.id === 'C4')).toMatchObject({ average: 120, percent: 60 })
    expect(panel.recurring).toEqual([{ category: 'ortografia', excerpt: 'concerteza', students: 2 }])
    expect(panel.marksByCategory).toEqual([{ category: 'ortografia', label: 'Ortografia e acentuação', marks: 2, students: 2 }])
    expect(panel.distribution.map((band) => band.count)).toEqual([0, 0, 0, 2, 1])
  })

  it('sem aprovadas: sem média', () => {
    expect(computeClassPanel(rubric, [row(4, 'Duda', 'analisada', null, 'x')]).grade.average).toBeNull()
  })
})

describe('atividade no Classroom', () => {
  it('título com gênero e tema, cortado em 120 caracteres', () => {
    expect(essayCourseWorkTitle('Celular na escola', 'Artigo de opinião')).toBe('Redação · Artigo de opinião: Celular na escola')
    expect(essayCourseWorkTitle('x'.repeat(200), 'Crônica').length).toBe(118)
  })
})
