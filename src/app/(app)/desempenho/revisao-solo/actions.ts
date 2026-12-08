'use server'

import { getCurrentApiUser } from '@/app/api/pedagogical/_helpers/auth'
import { AiBudgetExceededError } from '@/lib/ai/operationBudget'
import { isStaffSuperuser } from '@/lib/auth/roles'
import { suggestSoloExpectedForExam } from '@/lib/pedagogical/soloExpectedSuggestionService'
import { saveSoloReview, SoloReviewConflict } from '@/lib/pedagogical/soloReviewService'
import { soloReviewDecisionSchema, soloReviewFiltersSchema } from '@/lib/pedagogical/soloReviewTypes'

export async function submitSoloReview(rawFilters: unknown, rawDecision: unknown) {
  const { user } = await getCurrentApiUser()
  if (!user || !isStaffSuperuser(user.role)) {
    return { error: 'A revisão SOLO está disponível para Direção e Coordenação.' }
  }

  const filters = soloReviewFiltersSchema.safeParse(rawFilters)
  const decision = soloReviewDecisionSchema.safeParse(rawDecision)
  if (!filters.success || !decision.success) {
    return { error: 'Confira os filtros, o nível escolhido e a justificativa.' }
  }
  try {
    await saveSoloReview(filters.data, decision.data, user.id)
    return { error: null }
  } catch (error) {
    if (error instanceof SoloReviewConflict) return { error: error.message }
    console.error('[solo-review] Erro ao registrar revisão', { action: decision.data.action })
    return { error: 'Não foi possível registrar a revisão. Tente novamente.' }
  }
}

export async function requestSoloSuggestions(rawFilters: unknown, examId: number) {
  const { user } = await getCurrentApiUser()
  if (!user || !isStaffSuperuser(user.role)) {
    return { error: 'A revisão SOLO está disponível para Direção e Coordenação.' }
  }
  const filters = soloReviewFiltersSchema.safeParse(rawFilters)
  if (!filters.success || !Number.isInteger(examId) || examId < 1 || examId > 2147483647) {
    return { error: 'Confira o recorte e a prova selecionada.' }
  }
  try {
    const result = await suggestSoloExpectedForExam(filters.data, examId, user.id)
    return { error: null, ...result }
  } catch (error) {
    if (error instanceof SoloReviewConflict) return { error: error.message }
    if (error instanceof AiBudgetExceededError) return { error: 'O limite diário de operações de IA foi atingido.' }
    console.error('[solo-review] Falha ao gerar sugestões', { examId })
    return { error: 'Não foi possível gerar sugestões válidas. Tente novamente ou revise os itens manualmente.' }
  }
}
