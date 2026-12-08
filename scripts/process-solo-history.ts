import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { db } from '@/db/client'
import { examCorrections, generatedExams } from '@/db/schema'
import type { ExamGenerationResult } from '@/lib/gemini/examSchema'
import { enqueueExpectedSolo, enqueueObservedSolo } from '@/lib/pedagogical/enqueueSoloAutomation'
import { runSoloAutomation } from '@/lib/pedagogical/soloAutomationJob'
import { eligibleSoloAnswers, soloInputVersion, SOLO_ELIGIBLE_EXAM_STATUSES } from '@/lib/pedagogical/soloAutomationPolicy'
import type { CorrectionAnswer } from '@/types/correction'

async function main() {
  const exams = await db.select({
    id: generatedExams.id, segment: generatedExams.segment, grade: generatedExams.gradeYear,
    data: generatedExams.generationPayload, createdBy: generatedExams.createdBy,
  }).from(generatedExams).where(and(
    eq(generatedExams.examKind, 'prova'), isNull(generatedExams.archivedAt),
    inArray(generatedExams.status, SOLO_ELIGIBLE_EXAM_STATUSES),
  )).orderBy(
    desc(sql`(${generatedExams.segment} = 'anos-iniciais' AND ${generatedExams.gradeYear} = 3)`),
    desc(generatedExams.academicYear), desc(generatedExams.bimester), desc(generatedExams.id),
  )

  const stats = { exams: 0, expectedSaved: 0, expectedJobs: 0, observedSaved: 0, observedJobs: 0 }
  for (const exam of exams) {
    const payload = exam.data as ExamGenerationResult
    if (!Array.isArray(payload?.questions) || !payload.questions.length) continue
    const result = await runSoloAutomation({ examId: exam.id, version: soloInputVersion(payload) }, { allowModelCalls: false })
    stats.expectedSaved += result.saved
    if (!result.stale && result.withoutEvidence && await enqueueExpectedSolo(exam.id, payload, exam.createdBy, true)) stats.expectedJobs++

    const corrections = await db.select({ id: examCorrections.id, answers: examCorrections.answers, createdBy: examCorrections.createdBy })
      .from(examCorrections).where(and(eq(examCorrections.examId, exam.id),
        eq(examCorrections.status, 'revisado'), eq(examCorrections.attendanceStatus, 'presente')))
    for (const correction of corrections) {
      const answers = correction.answers as CorrectionAnswer[]
      if (!eligibleSoloAnswers(answers).length) continue
      const observed = await runSoloAutomation({
        examId: exam.id, correctionId: correction.id, version: soloInputVersion(payload, answers),
      }, { allowModelCalls: false })
      stats.observedSaved += observed.saved
      if (!observed.stale && observed.withoutEvidence
        && await enqueueObservedSolo(exam.id, correction.id, payload, answers, correction.createdBy, true)) stats.observedJobs++
    }
    stats.exams++
    if (stats.exams % 20 === 0) console.log(JSON.stringify(stats))
  }
  console.log(JSON.stringify({ ...stats, complete: true }))
}

main().then(() => process.exit(0), (error: unknown) => {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error
  console.error(cause instanceof Error ? cause.name : 'Erro inesperado ao processar o histórico SOLO.')
  process.exit(1)
})
