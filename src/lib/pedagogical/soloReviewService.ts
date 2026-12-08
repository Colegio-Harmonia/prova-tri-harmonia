import { and, eq, sql } from 'drizzle-orm'
import { db } from '@/db/client'
import { pedagogicalCategories, pedagogicalClassifications, pedagogicalTaxonomies } from '@/db/schema'
import { recordClassificationAudit } from './auditService'
import { SOLO_ELIGIBLE_EXAM_STATUSES } from './soloAutomationPolicy'
import {
  soloReviewPageSize,
  soloSuggestionBatchSize,
  type SoloReviewDecision,
  type SoloReviewFilters,
  type SoloReviewKind,
} from './soloReviewTypes'

type QueryDb = Pick<typeof db, 'execute'>

type ReviewQuestion = {
  type: 'objetiva' | 'descritiva'
  statement: string
  supportText?: string | null
  expectedAnswer?: string | null
  gradingCriteria?: string | null
  alternatives?: Array<{ letter: string; text: string }> | null
  correctLetter?: string | null
  commentedResolution?: string | null
  hasVisual?: boolean
}

type ReviewItem = {
  examId: number
  questionNumber: number
  subject: string
  gradeYear: number
  academicYear: number
  bimester: number | null
  question: ReviewQuestion
  pendingCount?: number
}

type PlannedItem = ReviewItem & {
  classificationId: number | null
  category: string | null
  classificationSource: string | null
  evidence: string | null
  explanation: string | null
  hasMissingSuggestions: boolean
}

type ObservedItem = ReviewItem & {
  classificationId: number
  studentName: string
  studentAnswer: string
  category: string
  evidence: string | null
  explanation: string | null
}

function examScope(filters: SoloReviewFilters) {
  const eligibleStatuses = sql.join(SOLO_ELIGIBLE_EXAM_STATUSES.map((status) => sql`${status}`), sql`, `)
  const constraints = [sql`e.exam_kind = 'prova' AND e.archived_at IS NULL AND e.status IN (${eligibleStatuses})`]
  if (filters.segment) constraints.push(sql`e.segment = ${filters.segment}`)
  if (filters.subject) constraints.push(sql`e.subject = ${filters.subject}`)
  if (filters.gradeYear) constraints.push(sql`e.grade_year = ${filters.gradeYear}`)
  if (filters.classroomCourseId) constraints.push(sql`e.classroom_course_id = ${filters.classroomCourseId}`)
  if (filters.examId) constraints.push(sql`e.id = ${filters.examId}`)
  if (filters.assignedTo) constraints.push(sql`e.assigned_to = ${filters.assignedTo}`)
  if (filters.academicYear) constraints.push(sql`e.academic_year = ${filters.academicYear}`)
  if (filters.bimester) constraints.push(sql`e.bimester = ${filters.bimester}`)
  return sql.join(constraints, sql` AND `)
}

const examColumns = sql`
  e.id AS "examId", e.subject, e.grade_year AS "gradeYear",
  e.academic_year AS "academicYear", e.bimester,
  (q.value->>'number')::int AS "questionNumber",
  jsonb_build_object(
    'type', q.value->>'type', 'statement', q.value->>'statement',
    'supportText', q.value->>'supportText', 'expectedAnswer', q.value->>'expectedAnswer',
    'gradingCriteria', q.value->>'gradingCriteria', 'alternatives', q.value->'alternatives',
    'correctLetter', q.value->>'correctLetter', 'commentedResolution', q.value->>'commentedResolution',
    'hasVisual', q.value->'hasImage' = 'true'::jsonb OR q.value->'needsImage' = 'true'::jsonb
  ) AS question
`
const reviewableCorrection = sql`c.status = 'revisado' AND c.attendance_status = 'presente'`
// Alguns registros antigos guardam respostas fora do formato de lista.
const correctionAnswers = sql`jsonb_array_elements(
  CASE WHEN jsonb_typeof(c.answers) = 'array' THEN c.answers ELSE '[]'::jsonb END
) AS a(value)`
const examQuestions = sql`jsonb_array_elements(
  CASE WHEN jsonb_typeof(e.generation_payload->'questions') = 'array'
    THEN e.generation_payload->'questions' ELSE '[]'::jsonb END
) AS q(value)`

function pendingQuestions(filters: SoloReviewFilters, queryDb: QueryDb, options: {
  tail: ReturnType<typeof sql>
  target?: { examId: number; questionNumber: number }
  classificationId?: number
  onlyMissing?: boolean
  list?: boolean
}) {
  const target = options.target
  return queryDb.execute<PlannedItem>(sql`
    SELECT ${examColumns}, pc.id AS "classificationId", pc.classification_code AS category,
      pc.source AS "classificationSource", pc.evidence, pc.explanation
      ${options.list ? sql`, (count(*) OVER ())::int AS "pendingCount",
        bool_or(pc.id IS NULL) OVER (PARTITION BY e.id) AS "hasMissingSuggestions"` : sql.empty()}
    FROM generated_exams e
    CROSS JOIN LATERAL ${examQuestions}
    LEFT JOIN pedagogical_classifications pc
      ON pc.taxonomy_id = (SELECT id FROM pedagogical_taxonomies WHERE code = 'SOLO_EXPECTED')
      AND pc.classifiable_type = 'generated_exam_question' AND pc.is_current
      AND pc.classifiable_id = e.id AND pc.classifiable_sub_id = (q.value->>'number')::int
    WHERE ${examScope(filters)}
      AND q.value->>'type' IN ('objetiva', 'descritiva')
      AND jsonb_typeof(q.value->'number') = 'number'
      AND pc.status IS DISTINCT FROM 'aprovada'
      ${filters.answerType ? sql`AND q.value->>'type' = ${filters.answerType}` : sql.empty()}
      ${target ? sql`AND e.id = ${target.examId} AND (q.value->>'number')::int = ${target.questionNumber}` : sql.empty()}
      ${options.onlyMissing ? sql`AND pc.id IS NULL` : sql.empty()}
      ${options.classificationId ? sql`AND pc.id = ${options.classificationId}` : sql.empty()}
      ${options.tail}
  `)
}

function suggestedAnswers(filters: SoloReviewFilters, queryDb: QueryDb, options: { tail: ReturnType<typeof sql>; classificationId?: number }) {
  return queryDb.execute<ObservedItem>(sql`
    SELECT ${examColumns}, pc.id AS "classificationId", c.student_name AS "studentName",
      a.value->>'transcribedAnswer' AS "studentAnswer", pc.classification_code AS category,
      pc.evidence, pc.explanation
      ${options.classificationId ? sql.empty() : sql`, (count(*) OVER ())::int AS "pendingCount"`}
    FROM pedagogical_classifications pc
    JOIN pedagogical_taxonomies t ON t.id = pc.taxonomy_id AND t.code = 'SOLO_OBSERVED'
    JOIN exam_corrections c ON c.id = pc.classifiable_id
    JOIN generated_exams e ON e.id = c.exam_id
    JOIN LATERAL ${correctionAnswers} ON a.value->>'questionNumber' = pc.classifiable_sub_id::text
    JOIN LATERAL ${examQuestions} ON q.value->>'number' = pc.classifiable_sub_id::text
    WHERE ${examScope(filters)} AND ${reviewableCorrection}
      AND pc.classifiable_type = 'exam_correction_answer' AND pc.is_current
      AND pc.source = 'AI' AND pc.status IN ('sugerida', 'em_revisao')
      AND a.value->>'type' = 'descritiva' AND jsonb_typeof(a.value->'finalGrade') = 'number'
      ${filters.answerType === 'objetiva' ? sql`AND false` : sql.empty()}
      ${options.classificationId ? sql`AND pc.id = ${options.classificationId}` : sql.empty()}
      ${options.tail}
  `)
}

export async function listSoloReview(filters: SoloReviewFilters, kind: SoloReviewKind, page: number) {
  const pageLimit = sql`LIMIT ${soloReviewPageSize + 1} OFFSET ${(page - 1) * soloReviewPageSize}`
  if (kind === 'questoes') {
    const rows = await pendingQuestions(filters, db, { tail: sql`ORDER BY e.id DESC, "questionNumber" ${pageLimit}`, list: true })
    return { kind, rows: rows.slice(0, soloReviewPageSize), hasNext: rows.length > soloReviewPageSize, total: rows[0]?.pendingCount ?? 0 }
  }
  const rows = await suggestedAnswers(filters, db, { tail: sql`ORDER BY e.id, "questionNumber", pc.id ${pageLimit}` })
  return { kind, rows: rows.slice(0, soloReviewPageSize), hasNext: rows.length > soloReviewPageSize, total: rows[0]?.pendingCount ?? 0 }
}

export class SoloReviewConflict extends Error {
  constructor() {
    super('Este item saiu da fila ou já foi revisado. Atualize a página para continuar.')
  }
}

function suggestionBatch(filters: SoloReviewFilters, queryDb: QueryDb, examId: number, lock = false) {
  if (filters.examId && filters.examId !== examId) throw new SoloReviewConflict()
  return pendingQuestions({ ...filters, examId }, queryDb, {
    onlyMissing: true,
    tail: sql`ORDER BY "questionNumber" LIMIT ${soloSuggestionBatchSize} ${lock ? sql`FOR UPDATE OF e` : sql.empty()}`,
  })
}

export function loadSoloSuggestionBatch(filters: SoloReviewFilters, examId: number) {
  return suggestionBatch(filters, db, examId)
}

type ExpectedSuggestion = {
  number: number
  category: string
  justification: string
  evidence: string
}

export async function persistSoloSuggestionBatch(
  filters: SoloReviewFilters,
  examId: number,
  original: Awaited<ReturnType<typeof loadSoloSuggestionBatch>>,
  proposals: ExpectedSuggestion[],
  userId: number,
) {
  if (!proposals.length) return 0
  return db.transaction(async (tx) => {
    const current = await suggestionBatch(filters, tx, examId, true)
    const originalByNumber = new Map(original.map((item) => [item.questionNumber, JSON.stringify(item.question)]))
    const eligible = new Set(current
      .filter((item) => originalByNumber.get(item.questionNumber) === JSON.stringify(item.question))
      .map((item) => item.questionNumber))
    const categories = await tx.select({
      id: pedagogicalCategories.id,
      code: pedagogicalCategories.code,
      taxonomyId: pedagogicalTaxonomies.id,
      manualVersion: pedagogicalTaxonomies.manualVersion,
    }).from(pedagogicalCategories)
      .innerJoin(pedagogicalTaxonomies, eq(pedagogicalCategories.taxonomyId, pedagogicalTaxonomies.id))
      .where(and(
        eq(pedagogicalTaxonomies.code, 'SOLO_EXPECTED'),
        eq(pedagogicalTaxonomies.isActive, true),
        eq(pedagogicalCategories.isActive, true),
      ))
    const byCode = new Map(categories.map((category) => [category.code, category]))
    let savedCount = 0
    for (const proposal of proposals) {
      if (!eligible.has(proposal.number)) continue
      const category = byCode.get(proposal.category)
      if (!category) throw new Error('Categoria SOLO inativa ou ausente.')
      const now = new Date()
      const [saved] = await tx.insert(pedagogicalClassifications).values({
        classifiableType: 'generated_exam_question',
        classifiableId: examId,
        classifiableSubId: proposal.number,
        taxonomyId: category.taxonomyId,
        categoryId: category.id,
        classificationCode: category.code,
        source: 'AI',
        status: 'sugerida',
        isCurrent: true,
        explanation: proposal.justification,
        evidence: proposal.evidence,
        manualVersion: category.manualVersion,
        promptVersion: 'solo-expected-review-v1',
        createdBy: userId,
        updatedAt: now,
      }).onConflictDoNothing().returning()
      if (!saved) continue
      await recordClassificationAudit(tx, {
        classificationId: saved.id, action: 'created', newValue: saved,
        reason: 'Sugestão gerada na fila de revisão SOLO.', performedBy: userId,
      })
      savedCount++
    }
    return savedCount
  })
}

export async function saveSoloReview(filters: SoloReviewFilters, decision: SoloReviewDecision, reviewerId: number) {
  return db.transaction(async (tx) => {
    let previous: typeof pedagogicalClassifications.$inferSelect | undefined
    let target: { classifiableType: 'generated_exam_question' | 'exam_correction_answer'; classifiableId: number; classifiableSubId: number }

    if (decision.action === 'classificar') {
      const [question] = await pendingQuestions(filters, tx, {
        target: decision, onlyMissing: true,
        // Serializa revisões da mesma prova e protege o enunciado durante o registro.
        tail: sql`FOR UPDATE OF e`,
      })
      if (!question) throw new SoloReviewConflict()
      target = { classifiableType: 'generated_exam_question', classifiableId: question.examId, classifiableSubId: question.questionNumber }
    } else {
      const options = { classificationId: decision.classificationId }
      const [item] = decision.classificationKind === 'questoes'
        ? await pendingQuestions(filters, tx, { ...options, tail: sql`FOR UPDATE OF e` })
        : await suggestedAnswers(filters, tx, { ...options, tail: sql`FOR UPDATE OF pc, c` })
      if (!item) throw new SoloReviewConflict()
      const [classification] = await tx.select().from(pedagogicalClassifications)
        .where(eq(pedagogicalClassifications.id, decision.classificationId)).for('update')
      if (!classification?.isCurrent || (classification.status !== 'sugerida' && classification.status !== 'em_revisao')) throw new SoloReviewConflict()
      previous = classification

      if (decision.action === 'aprovar' || decision.action === 'rejeitar') {
        const now = new Date()
        const approve = decision.action === 'aprovar'
        const [updated] = await tx.update(pedagogicalClassifications)
          .set(approve
            ? { status: 'aprovada', approvedBy: reviewerId, approvedAt: now, updatedAt: now }
            : { status: 'rejeitada', isCurrent: false, updatedAt: now })
          .where(eq(pedagogicalClassifications.id, previous.id))
          .returning()
        await recordClassificationAudit(tx, {
          classificationId: previous.id,
          action: approve ? 'approved' : 'rejected',
          previousValue: previous,
          newValue: updated,
          reason: decision.action === 'rejeitar' ? decision.reason : 'Sugestão aprovada na revisão SOLO.',
          performedBy: reviewerId,
        })
        return
      }
      if (previous.classifiableSubId === null) throw new SoloReviewConflict()
      target = {
        classifiableType: decision.classificationKind === 'questoes' ? 'generated_exam_question' : 'exam_correction_answer',
        classifiableId: previous.classifiableId,
        classifiableSubId: previous.classifiableSubId,
      }
    }

    const taxonomyCode = target.classifiableType === 'generated_exam_question' ? 'SOLO_EXPECTED' : 'SOLO_OBSERVED'
    const [category] = await tx.select({
      id: pedagogicalCategories.id,
      taxonomyId: pedagogicalTaxonomies.id,
      manualVersion: pedagogicalTaxonomies.manualVersion,
    }).from(pedagogicalCategories)
      .innerJoin(pedagogicalTaxonomies, eq(pedagogicalCategories.taxonomyId, pedagogicalTaxonomies.id))
      .where(and(
        eq(pedagogicalTaxonomies.code, taxonomyCode),
        eq(pedagogicalTaxonomies.isActive, true),
        eq(pedagogicalCategories.code, decision.category),
        eq(pedagogicalCategories.isActive, true),
      ))
    if (!category) throw new Error('Categoria SOLO inativa ou ausente.')

    const now = new Date()
    if (previous) {
      const [replaced] = await tx.update(pedagogicalClassifications)
        .set({ status: 'substituida', isCurrent: false, updatedAt: now })
        .where(eq(pedagogicalClassifications.id, previous.id)).returning()
      await recordClassificationAudit(tx, {
        classificationId: previous.id, action: 'superseded',
        previousValue: previous, newValue: replaced, reason: decision.reason, performedBy: reviewerId,
      })
    }
    const [saved] = await tx.insert(pedagogicalClassifications).values({
      ...target,
      taxonomyId: category.taxonomyId,
      categoryId: category.id,
      classificationCode: decision.category,
      source: 'PEDAGOGICAL_REVIEW',
      status: 'aprovada',
      isCurrent: true,
      explanation: decision.reason,
      manualVersion: category.manualVersion,
      version: (previous?.version ?? 0) + 1,
      supersedesId: previous?.id ?? null,
      createdBy: reviewerId,
      approvedBy: reviewerId,
      approvedAt: now,
      updatedAt: now,
    }).onConflictDoNothing().returning()
    if (!saved) throw new SoloReviewConflict()

    await recordClassificationAudit(tx, {
      classificationId: saved.id,
      action: previous ? 'edited' : 'approved',
      previousValue: previous,
      newValue: saved,
      reason: decision.reason,
      performedBy: reviewerId,
    })
  })
}
