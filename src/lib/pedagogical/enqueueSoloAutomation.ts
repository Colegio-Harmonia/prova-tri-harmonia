import { and, eq, inArray, sql } from 'drizzle-orm'
import { db } from '@/db/client'
import { generationJobs, type GenerationJobType } from '@/db/schema'
import type { ExamGenerationResult } from '@/lib/gemini/examSchema'
import type { CorrectionAnswer } from '@/types/correction'
import { eligibleSoloAnswers, soloInputVersion, type SoloJobPayload } from './soloAutomationPolicy'

async function enqueueSolo(jobType: GenerationJobType, payload: SoloJobPayload, requestedBy: number, historical: boolean) {
  const target = payload.correctionId ?? payload.examId
  const targetFilter = payload.correctionId
    ? sql`${generationJobs.payload}->>'correctionId' = ${String(target)}`
    : sql`${generationJobs.payload}->>'examId' = ${String(target)}`
  return db.transaction(async (tx) => {
    // Aprovação e uploads da mesma prova podem chegar de navegadores diferentes.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${jobType}), ${target})`)
    const existing = await tx.query.generationJobs.findFirst({
      where: and(
        eq(generationJobs.jobType, jobType),
        inArray(generationJobs.status, ['pendente', 'gerando', 'concluido']),
        sql`(${generationJobs.status} <> 'concluido' OR ${generationJobs.resultRef}->>'stale' IS DISTINCT FROM 'true')`,
        sql`${generationJobs.payload}->>'version' = ${payload.version}`,
        targetFilter,
      ),
      columns: { id: true },
    })
    if (existing) return false
    await tx.insert(generationJobs).values({ jobType, payload, requestedBy, maxAttempts: 2, ...(historical ? { priority: 10 } : {}) })
    return true
  })
}

export async function enqueueExpectedSolo(examId: number, payload: ExamGenerationResult, requestedBy: number, historical = false) {
  if (!Array.isArray(payload?.questions) || !payload.questions.length) return false
  return enqueueSolo('classificar_solo_prova', { examId, version: soloInputVersion(payload) }, requestedBy, historical)
}

export async function enqueueObservedSolo(
  examId: number, correctionId: number, payload: ExamGenerationResult, answers: CorrectionAnswer[], requestedBy: number, historical = false,
) {
  if (!eligibleSoloAnswers(answers).length) return false
  return enqueueSolo('classificar_solo_respostas', { examId, correctionId, version: soloInputVersion(payload, answers) }, requestedBy, historical)
}
