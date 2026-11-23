import { and, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/db/client'
import { essaySubmissions, generationJobs, users } from '@/db/schema'
import { analyzeEssay } from './essayAnalysis'
import { emptyTeacherReview } from './essayGrading'
import { EssayStoreError, getEssayPrompt } from './essayPromptStore'
import { listPromptSubmissions, loadSubmissionContext, readSubmissionImage, type StoredAnalysis } from './essaySubmissionStore'
import { transcribeEssay, type EssayTranscription } from './essayTranscription'

type Viewer = { id: number; role: string }

export const ESSAY_JOB_TYPE = 'processar_redacao' as const
export const processarRedacaoJobPayloadSchema = z.object({ submissionId: z.number().int().positive(), promptId: z.number().int().positive() }).strict()

/** Transcreve a redação e descarta análise anterior, que dependia do texto antigo. */
export async function transcribeSubmission(viewer: Viewer, submissionId: number): Promise<EssayTranscription> {
  const { submission, draft } = await loadSubmissionContext(viewer, submissionId)
  if (submission.status === 'aprovada') throw new EssayStoreError(409, 'A correção já foi aprovada.')
  const transcription = await transcribeEssay(await readSubmissionImage(submission.imageKey), draft.lines)
  await db.update(essaySubmissions).set({ transcription, analysis: null, teacherReview: null, status: 'transcrita', updatedAt: new Date() }).where(eq(essaySubmissions.id, submissionId))
  return transcription
}

/** IA sugere marcas e níveis sobre a transcrição; nada vira nota sem o professor. */
export async function analyzeSubmission(viewer: Viewer, submissionId: number) {
  const { submission, transcription, rubric, draft, gradeLabel } = await loadSubmissionContext(viewer, submissionId)
  if (submission.status === 'aprovada') throw new EssayStoreError(409, 'A correção já foi aprovada.')
  if (!transcription) throw new EssayStoreError(409, 'Transcreva a redação antes de analisar.')
  const analysis: StoredAnalysis = { ...(await analyzeEssay({ rubric, draft, gradeLabel, transcription })), rubric }
  const teacherReview = emptyTeacherReview(analysis)
  await db.update(essaySubmissions).set({ analysis, teacherReview, status: 'analisada', updatedAt: new Date() }).where(eq(essaySubmissions.id, submissionId))
  return { analysis, teacherReview }
}

/**
 * Executado pelo worker: leva a redação até "analisada", retomando de onde
 * parou (uma redação já transcrita só é analisada). Redação já analisada ou
 * aprovada não é tocada: o trabalho do professor nunca é sobrescrito.
 */
export async function processSubmissionJob(payload: z.infer<typeof processarRedacaoJobPayloadSchema>, requestedBy: number) {
  const viewer = await db.query.users.findFirst({ where: eq(users.id, requestedBy) })
  if (!viewer) throw new Error('Usuário que pediu o processamento não existe mais.')
  const submission = await db.query.essaySubmissions.findFirst({ where: eq(essaySubmissions.id, payload.submissionId) })
  if (!submission || submission.essayPromptId !== payload.promptId) throw new Error('Redação não encontrada para esta proposta.')
  if (submission.status === 'analisada' || submission.status === 'aprovada') return { status: submission.status, skipped: true }
  if (submission.status === 'importada') await transcribeSubmission(viewer, payload.submissionId)
  await analyzeSubmission(viewer, payload.submissionId)
  return { status: 'analisada' as const, skipped: false }
}

/** Enfileira as redações da proposta que ainda não foram analisadas, sem duplicar quem já está na fila. */
export async function enqueuePromptProcessing(viewer: Viewer, promptId: number) {
  await getEssayPrompt(viewer, promptId)
  const pending = (await listPromptSubmissions(promptId)).filter((item) => item.status === 'importada' || item.status === 'transcrita')
  if (!pending.length) return { queued: 0, alreadyQueued: 0, nothingToDo: true }
  const active = await activeJobsBySubmission(promptId)
  const toQueue = pending.filter((item) => !active.has(item.id))
  if (toQueue.length) {
    await db.insert(generationJobs).values(toQueue.map((item) => ({
      jobType: ESSAY_JOB_TYPE,
      payload: { submissionId: item.id, promptId },
      requestedBy: viewer.id,
      priority: 6,
      maxAttempts: 2,
    }))).onConflictDoNothing()
  }
  return { queued: toQueue.length, alreadyQueued: pending.length - toQueue.length, nothingToDo: false }
}

async function activeJobsBySubmission(promptId: number) {
  const rows = await db.select({ payload: generationJobs.payload, status: generationJobs.status, errorMessage: generationJobs.errorMessage }).from(generationJobs)
    .where(and(eq(generationJobs.jobType, ESSAY_JOB_TYPE), inArray(generationJobs.status, ['pendente', 'gerando']), sql`(${generationJobs.payload} ->> 'promptId')::int = ${promptId}`))
  return new Map(rows.map((row) => [(row.payload as { submissionId: number }).submissionId, row]))
}

/** Andamento da turma: status de cada redação e se está na fila, processando ou falhou. */
export async function promptProcessingStatus(viewer: Viewer, promptId: number) {
  await getEssayPrompt(viewer, promptId)
  const submissions = await listPromptSubmissions(promptId)
  const active = await activeJobsBySubmission(promptId)
  const failed = await db.select({ payload: generationJobs.payload, errorMessage: generationJobs.errorMessage, id: generationJobs.id }).from(generationJobs)
    .where(and(eq(generationJobs.jobType, ESSAY_JOB_TYPE), eq(generationJobs.status, 'erro'), sql`(${generationJobs.payload} ->> 'promptId')::int = ${promptId}`))
  const lastFailure = new Map<number, string | null>()
  for (const row of failed.sort((a, b) => a.id - b.id)) lastFailure.set((row.payload as { submissionId: number }).submissionId, row.errorMessage)
  return submissions.map((submission) => {
    const job = active.get(submission.id)
    const queue = job ? (job.status === 'gerando' ? 'processando' : job.errorMessage ? 'aguardando' : 'na_fila') : submission.status === 'importada' || submission.status === 'transcrita' ? (lastFailure.has(submission.id) ? 'falhou' : null) : null
    return { ...submission, queue, queueMessage: job?.errorMessage ?? (queue === 'falhou' ? lastFailure.get(submission.id) ?? null : null) }
  })
}
