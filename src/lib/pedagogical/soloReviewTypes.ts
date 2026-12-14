import { z } from 'zod'

export const IMPORTED_SOLO_PLACEHOLDER = 'Importada; classificação pedagógica pendente de revisão.'

export const SOLO_EXPECTED_LEVELS = ['UNIESTRUTURAL', 'MULTIESTRUTURAL', 'RELACIONAL', 'ABSTRATO_AMPLIADO'] as const
export const SOLO_OBSERVED_LEVELS = ['PRE_ESTRUTURAL', ...SOLO_EXPECTED_LEVELS] as const
export const SOLO_LEVEL_LABELS: Record<(typeof SOLO_OBSERVED_LEVELS)[number], string> = {
  PRE_ESTRUTURAL: 'Pré-estrutural',
  UNIESTRUTURAL: 'Uniestrutural',
  MULTIESTRUTURAL: 'Multiestrutural',
  RELACIONAL: 'Relacional',
  ABSTRATO_AMPLIADO: 'Abstrato ampliado',
}

const optionalInt = (min: number, max: number) => z.coerce.number().int().min(min).max(max).optional()
export const soloReviewFiltersSchema = z.object({
  segment: z.enum(['anos-iniciais', 'anos-finais', 'ensino-medio']).optional(),
  subject: z.string().min(1).max(160).optional(),
  gradeYear: optionalInt(1, 12),
  classroomCourseId: z.string().min(1).max(100).optional(),
  examId: optionalInt(1, 2147483647),
  assignedTo: optionalInt(1, 2147483647),
  academicYear: optionalInt(2000, 2100),
  bimester: optionalInt(1, 4),
  answerType: z.enum(['objetiva', 'descritiva']).optional(),
})

export const soloReviewPageSize = 12
export const soloSuggestionBatchSize = 12
export type SoloReviewFilters = z.infer<typeof soloReviewFiltersSchema>
export type SoloReviewKind = 'questoes' | 'discursivas'

const classificationKind = z.enum(['questoes', 'discursivas']).default('discursivas')
export const soloReviewDecisionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('classificar'),
    examId: z.number().int().positive().max(2147483647),
    questionNumber: z.number().int().positive().max(2147483647),
    category: z.enum(SOLO_EXPECTED_LEVELS),
    reason: z.string().trim().min(1).max(1200),
  }),
  z.object({ action: z.literal('aprovar'), classificationId: z.number().int().positive().max(2147483647), classificationKind }),
  z.object({
    action: z.literal('ajustar'),
    classificationId: z.number().int().positive().max(2147483647),
    classificationKind,
    category: z.enum(SOLO_OBSERVED_LEVELS),
    reason: z.string().trim().min(1).max(1200),
  }),
  z.object({
    action: z.literal('rejeitar'),
    classificationId: z.number().int().positive().max(2147483647),
    classificationKind,
    reason: z.string().trim().min(1).max(1200),
  }),
])
export type SoloReviewDecision = z.infer<typeof soloReviewDecisionSchema>

export function soloReviewFilterParams(filters: SoloReviewFilters) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined) params.set(key, String(value))
  }
  return params
}
