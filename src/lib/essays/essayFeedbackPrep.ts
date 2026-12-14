import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/db/client'
import { essaySheets, essaySubmissions, generationJobs, users } from '@/db/schema'
import { upsertFeedbackFile } from './essayFeedbackDrive'
import { generateEssayFeedbackPdf } from './essayFeedbackPdf'
import { loadFeedbackInput } from './essaySubmissionStore'

type Viewer = { id: number; role: string }

export const FEEDBACK_JOB_TYPE = 'preparar_devolutiva' as const
export const prepararDevolutivaJobPayloadSchema = z.object({ submissionId: z.number().int().positive() }).strict()

export class FeedbackNotReadyError extends Error {}

/** O PDF no Drive corresponde à correção aprovada agora (nada mudou depois de gerado). */
export function feedbackIsFresh(row: { feedbackDriveFileId: string | null; feedbackPreparedAt: Date | null; approvedAt: Date | null }) {
  return Boolean(row.feedbackDriveFileId && row.feedbackPreparedAt && row.approvedAt && row.feedbackPreparedAt >= row.approvedAt)
}

/**
 * Gera o PDF da devolutiva e deixa no Drive, compartilhado com o aluno e a
 * professora. É a parte lenta do lançamento (cerca de 15 s por aluno), por
 * isso roda na fila logo que a correção é aprovada; o lançamento no
 * Classroom só publica o que já está pronto.
 */
export async function prepareFeedback(viewer: Viewer, submissionId: number): Promise<string> {
  const [row] = await db.select({
    status: essaySubmissions.status, approvedAt: essaySubmissions.approvedAt, promptId: essaySubmissions.essayPromptId,
    fileId: essaySubmissions.feedbackDriveFileId, preparedAt: essaySubmissions.feedbackPreparedAt,
    studentName: essaySheets.studentNameSnapshot, studentEmail: essaySheets.studentEmailSnapshot,
  }).from(essaySubmissions).innerJoin(essaySheets, eq(essaySheets.id, essaySubmissions.essaySheetId)).where(eq(essaySubmissions.id, submissionId))
  if (!row || row.status !== 'aprovada' || !row.approvedAt) throw new FeedbackNotReadyError('a correção não está aprovada')
  if (!row.studentEmail) throw new FeedbackNotReadyError('sem e-mail do aluno')
  if (feedbackIsFresh({ feedbackDriveFileId: row.fileId, feedbackPreparedAt: row.preparedAt, approvedAt: row.approvedAt })) return row.fileId!
  const teacherEmail = (await db.query.users.findFirst({ where: eq(users.id, viewer.id) }))?.email ?? null
  const pdf = await generateEssayFeedbackPdf([await loadFeedbackInput(viewer, submissionId)])
  const fileId = await upsertFeedbackFile({ promptId: row.promptId, studentName: row.studentName, studentEmail: row.studentEmail, teacherEmail, pdf, existingFileId: row.fileId })
  // Só marca como pronta se ninguém reabriu/reaprovou enquanto o PDF era gerado.
  await db.update(essaySubmissions).set({ feedbackDriveFileId: fileId, feedbackPreparedAt: new Date() })
    .where(and(eq(essaySubmissions.id, submissionId), eq(essaySubmissions.approvedAt, row.approvedAt)))
  await db.update(essaySubmissions).set({ feedbackDriveFileId: fileId }).where(eq(essaySubmissions.id, submissionId))
  return fileId
}

/** Põe a devolutiva na fila (sem duplicar tarefa ativa da mesma redação). */
export async function enqueueFeedbackPrep(requestedBy: number, submissionId: number) {
  await db.insert(generationJobs).values({ jobType: FEEDBACK_JOB_TYPE, payload: { submissionId }, requestedBy, priority: 7, maxAttempts: 3 }).onConflictDoNothing()
}

/** Executado pelo worker de redação. Correção reaberta ou sem e-mail: nada a fazer agora. */
export async function runFeedbackPrepJob(payload: z.infer<typeof prepararDevolutivaJobPayloadSchema>, requestedBy: number) {
  const viewer = await db.query.users.findFirst({ where: eq(users.id, requestedBy) })
  if (!viewer) throw new Error('Usuário que aprovou a correção não existe mais.')
  try {
    return { fileId: await prepareFeedback(viewer, payload.submissionId), skipped: false }
  } catch (error) {
    if (error instanceof FeedbackNotReadyError) return { skipped: true, reason: error.message }
    throw error
  }
}
