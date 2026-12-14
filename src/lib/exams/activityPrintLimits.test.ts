import { describe, expect, it, vi } from 'vitest'
import { ACTIVITY_MAX_QUESTIONS, ANSWER_CARD_MAX_OBJECTIVES, activityObjectiveCount } from './activityPrintLimits'

vi.mock('@/db/client', () => ({ db: {} }))

describe('limite da atividade impressa', () => {
  it('cabe no cartão-resposta com 70% de objetivas', () => {
    expect(ACTIVITY_MAX_QUESTIONS).toBe(22)
    expect(activityObjectiveCount(ACTIVITY_MAX_QUESTIONS)).toBe(ANSWER_CARD_MAX_OBJECTIVES)
    expect(activityObjectiveCount(ACTIVITY_MAX_QUESTIONS + 1)).toBeGreaterThan(ANSWER_CARD_MAX_OBJECTIVES)
  })
})

describe('bimestre da habilidade em atividade sem bimestre', () => {
  // Datas no meio do mês: o bimestre não depende do fuso.
  const may = new Date('2026-05-15T12:00:00Z') // 2º bimestre
  it('usa o bimestre do Planejamento e desempata pela data de aplicação', async () => {
    const { activitySkillBimester } = await import('@/lib/curriculum/masteryData')
    expect(activitySkillBimester([3], may)).toBe(3)
    expect(activitySkillBimester([1, 2, 3], may)).toBe(2)
    // Retomada: planejada antes, mas não na data — vale a mais recente antes dela.
    expect(activitySkillBimester([1], may)).toBe(1)
    expect(activitySkillBimester([1, 4], new Date('2026-08-15T12:00:00Z'))).toBe(1)
    expect(activitySkillBimester([1, 2, 4], new Date('2026-09-15T12:00:00Z'))).toBe(2)
    // Fora do Planejamento: vale a data.
    expect(activitySkillBimester(undefined, may)).toBe(2)
    expect(activitySkillBimester([], new Date('2026-11-15T12:00:00Z'))).toBe(4)
  })
})
