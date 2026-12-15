import { describe, expect, it } from 'vitest'
import { formatOfficialScore, officialScoreOf } from './officialScore'

const percentual = { percent: 72.5, decimal: 7.25, gradedQuestions: 8, objectiveTotal: 8, objectiveCorrect: 6, incompleteAnswers: 0 }

describe('nota oficial', () => {
  it('lê a nota TRI gravada, com a marca de aproximada', () => {
    const tri = { score: 612.4, theta: 0.3, sem: 0.2, itemsUsed: 8, itemsTotal: 8, approximate: false }
    expect(officialScoreOf({ method: 'tri', tri, noTriReason: null, percentual })).toEqual({ method: 'tri', score: 612.4, approximate: false })
    expect(formatOfficialScore(officialScoreOf({ method: 'tri', tri, noTriReason: null, percentual }))).toBe('612 TRI')
    expect(formatOfficialScore(officialScoreOf({ method: 'tri', tri: { ...tri, approximate: true }, noTriReason: null, percentual }))).toBe('612 TRI (aproximada)')
  })

  it('prova TRI sem item calibrado mostra o percentual, como a tela Corrigir', () => {
    expect(officialScoreOf({ method: 'tri', tri: null, noTriReason: 'sem calibração', percentual })).toEqual({ method: 'percentual', percent: 72.5, decimal: 7.25 })
  })

  it('pontuação percentual mostra o percentual em formato brasileiro', () => {
    const score = officialScoreOf({ method: 'percentual', ...percentual })
    expect(score).toEqual({ method: 'percentual', percent: 72.5, decimal: 7.25 })
    expect(formatOfficialScore(score)).toBe('72,5%')
    expect(formatOfficialScore(officialScoreOf({ method: 'percentual', ...percentual, percent: 100, decimal: 10 }))).toBe('100,0%')
  })

  it('sem pontuação gravada ou com registro malformado: sem nota oficial', () => {
    for (const value of [null, undefined, 'x', {}, { method: 'tri' }, { method: 'percentual', percent: '70' }, { method: 'outro', percent: 70, decimal: 7 }]) {
      expect(officialScoreOf(value)).toBeNull()
    }
    expect(formatOfficialScore(null)).toBe('—')
  })
})
