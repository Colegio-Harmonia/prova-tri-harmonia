import { and, eq } from 'drizzle-orm'
import { db } from '@/db/client'
import { examCorrections, generatedExams, pedagogicalCategories, pedagogicalClassifications, pedagogicalTaxonomies } from '@/db/schema'
import type { ExamGenerationResult } from '@/lib/gemini/examSchema'
import type { CorrectionAnswer } from '@/types/correction'
import { recordClassificationAudit } from './auditService'
import { classifyExpectedSoloBatch } from './soloExpectedSuggestionService'
import { verifiedSoloObservedEvidence } from './soloObservedClassificationService'
import { classifySoloObservedBatch, soloObservedBatchSize } from './soloObservedBatch'
import {
  eligibleSoloAnswers, preservesSoloClassification, SOLO_AUTOMATIC_PREFIX, SOLO_ELIGIBLE_EXAM_STATUSES,
  soloInputVersion, soloQuestionInput, type SoloJobPayload,
} from './soloAutomationPolicy'
import { soloSuggestionBatchSize } from './soloReviewTypes'

type Classification = typeof pedagogicalClassifications.$inferSelect
type Proposal = { number: number; category: string; justification: string; evidence: string; confidence?: number }
type QueryDb = Pick<typeof db, 'select'>

async function readInput(client: QueryDb, job: SoloJobPayload, lock = false) {
  const findExam = client.select({
    kind: generatedExams.examKind, status: generatedExams.status, archivedAt: generatedExams.archivedAt,
    data: generatedExams.generationPayload,
  }).from(generatedExams).where(eq(generatedExams.id, job.examId))
  const [exam] = await (lock ? findExam.for('update') : findExam)
  if (!exam || exam.kind !== 'prova' || exam.archivedAt !== null || !SOLO_ELIGIBLE_EXAM_STATUSES.some((status) => status === exam.status)) return null
  const payload = exam.data as ExamGenerationResult
  if (!Array.isArray(payload?.questions) || !payload.questions.length) return null

  if (!job.correctionId) return soloInputVersion(payload) === job.version
    ? { payload, answers: [] as CorrectionAnswer[], correctionUpdatedAt: null } : null
  const findCorrection = client.select({
    status: examCorrections.status, attendance: examCorrections.attendanceStatus, answers: examCorrections.answers,
    updatedAt: examCorrections.updatedAt,
  }).from(examCorrections).where(and(eq(examCorrections.id, job.correctionId), eq(examCorrections.examId, job.examId)))
  const [correction] = await (lock ? findCorrection.for('update') : findCorrection)
  if (!correction || correction.status !== 'revisado' || correction.attendance !== 'presente') return null
  const raw = correction.answers as CorrectionAnswer[]
  return soloInputVersion(payload, raw) === job.version
    ? { payload, answers: eligibleSoloAnswers(raw), correctionUpdatedAt: correction.updatedAt } : null
}

function classificationScope(job: SoloJobPayload, taxonomyId: number) {
  return and(
    eq(pedagogicalClassifications.taxonomyId, taxonomyId),
    eq(pedagogicalClassifications.classifiableType, job.correctionId ? 'exam_correction_answer' : 'generated_exam_question'),
    eq(pedagogicalClassifications.classifiableId, job.correctionId ?? job.examId),
    eq(pedagogicalClassifications.isCurrent, true),
  )
}

function byQuestion(classifications: Classification[]) {
  return new Map(classifications.map((classification) => [classification.classifiableSubId, classification]))
}

export async function runSoloAutomation(job: SoloJobPayload, { allowModelCalls = true } = {}) {
  const input = await readInput(db, job)
  if (!input) return { saved: 0, withoutEvidence: 0, stale: true }

  const taxonomyCode = job.correctionId ? 'SOLO_OBSERVED' : 'SOLO_EXPECTED'
  const taxonomy = await db.query.pedagogicalTaxonomies.findFirst({
    where: and(eq(pedagogicalTaxonomies.code, taxonomyCode), eq(pedagogicalTaxonomies.isActive, true)),
    columns: { id: true, manualVersion: true },
  })
  if (!taxonomy) throw new Error('Taxonomia SOLO indisponível.')
  const { id: taxonomyId, manualVersion } = taxonomy
  const scope = classificationScope(job, taxonomyId)
  const [current, categories] = await Promise.all([
    db.select().from(pedagogicalClassifications).where(scope),
    db.select({ id: pedagogicalCategories.id, code: pedagogicalCategories.code }).from(pedagogicalCategories)
      .where(and(eq(pedagogicalCategories.taxonomyId, taxonomyId), eq(pedagogicalCategories.isActive, true))),
  ])
  const currentByQuestion = byQuestion(current)
  const categoryByCode = new Map(categories.map((category) => [category.code, category.id]))
  const needsClassification = (number: number) => !preservesSoloClassification(currentByQuestion.get(number), job.version)
  const promptVersion = SOLO_AUTOMATIC_PREFIX + job.version
  let saved = 0
  let withoutEvidence = 0
  let stale = false

  async function persist(proposals: Proposal[]) {
    if (!proposals.length) return
    await db.transaction(async (tx) => {
      if (!await readInput(tx, job, true)) { stale = true; return }
      const latestByQuestion = byQuestion(await tx.select().from(pedagogicalClassifications).where(scope).for('update'))
      for (const proposal of proposals) {
        const previous = latestByQuestion.get(proposal.number)
        if (preservesSoloClassification(previous, job.version)) continue
        const categoryId = categoryByCode.get(proposal.category)
        if (!categoryId) throw new Error('Categoria SOLO indisponível.')
        const now = new Date()
        if (previous) {
          await tx.update(pedagogicalClassifications)
            .set({ isCurrent: false, status: 'substituida', updatedAt: now })
            .where(eq(pedagogicalClassifications.id, previous.id))
          await recordClassificationAudit(tx, {
            classificationId: previous.id, action: 'superseded', previousValue: previous,
            newValue: { status: 'substituida', isCurrent: false }, reason: 'Nova classificação automática SOLO.',
          })
        }
        const [classification] = await tx.insert(pedagogicalClassifications).values({
          classifiableType: job.correctionId ? 'exam_correction_answer' : 'generated_exam_question',
          classifiableId: job.correctionId ?? job.examId,
          classifiableSubId: proposal.number,
          taxonomyId,
          categoryId,
          classificationCode: proposal.category,
          confidence: proposal.confidence,
          source: 'AI',
          status: 'aprovada',
          explanation: proposal.justification,
          evidence: proposal.evidence,
          manualVersion,
          promptVersion,
          version: (previous?.version ?? 0) + 1,
          supersedesId: previous?.id ?? null,
          updatedAt: now,
        }).returning()
        await recordClassificationAudit(tx, {
          classificationId: classification.id, action: 'created', newValue: classification,
          reason: 'Classificação automática SOLO com justificativa e evidência. Sem aprovação humana.',
        })
        saved++
      }
    })
  }

  if (job.correctionId) {
    const presentQuestions = new Set(input.payload.questions.map((question) => question.number))
    const verified: Proposal[] = []
    const missing = input.answers.filter((answer) => {
      if (!needsClassification(answer.questionNumber)) return false
      if (!presentQuestions.has(answer.questionNumber)) { withoutEvidence++; return false }
      const stored = currentByQuestion.get(answer.questionNumber)
      if (stored?.status !== 'sugerida' || stored.source !== 'AI' || stored.promptVersion !== 'solo-observed-v1'
        || !input.correctionUpdatedAt || stored.createdAt < input.correctionUpdatedAt
        || (stored.confidence ?? 0) < 0.85 || !stored.explanation?.trim() || !stored.evidence?.trim()
        || !categoryByCode.has(stored.classificationCode)) return true
      const evidence = verifiedSoloObservedEvidence(answer.transcribedAnswer, stored.evidence.trim().replace(/^["“]([\s\S]*)["”]$/, '$1'))
      if (!evidence) return true
      verified.push({ number: answer.questionNumber, category: stored.classificationCode,
        justification: stored.explanation, evidence, confidence: stored.confidence ?? undefined })
      return false
    })
    await persist(verified)
    if (!allowModelCalls) return { saved, withoutEvidence: withoutEvidence + missing.length, stale }
    for (let i = 0; i < missing.length && !stale; i += soloObservedBatchSize) {
      const batch = await classifySoloObservedBatch(missing.slice(i, i + soloObservedBatchSize), input.payload)
      withoutEvidence += batch.withoutEvidence
      await persist(batch.proposals)
    }
  } else {
    const questions = input.payload.questions
      .filter((question) => needsClassification(question.number))
      .map((question) => ({ questionNumber: question.number, question: soloQuestionInput(question) }))
    const verified: Proposal[] = []
    const missing = questions.filter(({ questionNumber, question }) => {
      const stored = currentByQuestion.get(questionNumber)
      if (stored?.status !== 'sugerida' || stored.source !== 'AI' || stored.promptVersion !== 'solo-expected-review-v1') return true
      const { evidence, explanation } = stored
      const sources = [
        question.statement, question.supportText, question.expectedAnswer, question.gradingCriteria, question.commentedResolution,
        ...(question.alternatives ?? []).map((alternative) => alternative.text),
      ]
      if (!evidence?.trim() || !explanation?.trim() || !sources.some((source) => source?.includes(evidence))) return true
      verified.push({ number: questionNumber, category: stored.classificationCode, justification: explanation, evidence })
      return false
    })
    await persist(verified)
    if (!allowModelCalls) return { saved, withoutEvidence: missing.length, stale }
    for (let i = 0; i < missing.length && !stale; i += soloSuggestionBatchSize) {
      const batch = await classifyExpectedSoloBatch(missing.slice(i, i + soloSuggestionBatchSize))
      withoutEvidence += batch.withoutEvidence
      await persist(batch.proposals)
    }
  }
  return { saved, withoutEvidence, stale }
}
