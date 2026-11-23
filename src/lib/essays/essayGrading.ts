import { z } from 'zod'
import { MARK_CATEGORIES, scoredCriteria, type EssayAnalysis, type EssayMark } from './essayAnalysis'
import { essayReportCardGrade, type EssayRubric } from './essayRubric'

export const teacherMarkSchema = z.object({
  id: z.string().max(40),
  category: z.enum(MARK_CATEGORIES),
  criterion: z.string().max(40),
  line: z.number().int().min(1).max(40),
  wordStart: z.number().int().min(0),
  wordEnd: z.number().int().min(0),
  comment: z.string().max(600),
  suggestion: z.string().max(600).optional(),
  source: z.literal('professor'),
})

export const teacherReviewSchema = z.object({
  /** Decisão sobre cada marca sugerida pela IA; ausente = ainda não decidida (vale como aceita). */
  markDecisions: z.record(z.string(), z.enum(['aceita', 'removida'])),
  manualMarks: z.array(teacherMarkSchema).max(80),
  levels: z.record(z.string(), z.number().int()),
  comment: z.string().max(2000).optional(),
})
export type TeacherReview = z.infer<typeof teacherReviewSchema>

export function emptyTeacherReview(analysis: EssayAnalysis | null): TeacherReview {
  return { markDecisions: {}, manualMarks: [], levels: Object.fromEntries((analysis?.scores ?? []).map((score) => [score.criterion, score.level])), comment: '' }
}

/** Marcas que valem para o aluno: as da IA não removidas e as do professor. */
export function effectiveMarks(analysis: EssayAnalysis | null, review: TeacherReview): EssayMark[] {
  const fromAi = (analysis?.marks ?? []).filter((mark) => review.markDecisions[mark.id] !== 'removida')
  return [...fromAi, ...review.manualMarks]
}

/** Confere níveis contra a escala e calcula a nota do boletim (0 a 10). */
export function gradeTeacherReview(rubric: EssayRubric, review: TeacherReview): { grade: number; missing: string[] } {
  const criteria = scoredCriteria(rubric)
  const missing = criteria.filter((criterion) => review.levels[criterion.id] === undefined || !criterion.levels.includes(review.levels[criterion.id]!)).map((criterion) => criterion.label)
  if (missing.length) return { grade: NaN, missing }
  return { grade: essayReportCardGrade(rubric, review.levels), missing }
}
