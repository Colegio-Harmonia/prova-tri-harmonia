import { eq } from 'drizzle-orm'
import { db } from '@/db/client'
import { generatedExams } from '@/db/schema'

/**
 * Trava única de prova arquivada. Arquivar só tira a prova da visão ativa: os
 * resultados dos alunos (respostas, notas, nota TRI) são histórico permanente e
 * ficam só para leitura. Toda rota, processo automático ou script que grava em
 * exam_corrections passa por aqui. Ver docs/ARQUIVAMENTO_INDIVIDUAL_DE_PROVAS.md.
 */
export const ARCHIVED_RESULTS_LOCKED_MESSAGE = 'Prova arquivada: os resultados dos alunos ficam preservados e não podem ser alterados. Restaure a prova para fazer alterações.'

/** Motivo gravado na página de scan que chegou para uma prova arquivada. */
export const SCAN_EXAM_ARCHIVED = 'SCAN_EXAM_ARCHIVED'

export class ArchivedExamLockedError extends Error {
  readonly examId: number

  constructor(examId: number) {
    super(`Prova ${examId}: ${ARCHIVED_RESULTS_LOCKED_MESSAGE}`)
    this.name = 'ArchivedExamLockedError'
    this.examId = examId
  }
}

type Executor = Pick<typeof db, 'select'>

/** Lê o arquivamento agora (dentro da transação, quando houver uma). */
export async function isExamArchived(examId: number, executor: Executor = db) {
  const [row] = await executor.select({ archivedAt: generatedExams.archivedAt })
    .from(generatedExams).where(eq(generatedExams.id, examId)).limit(1)
  return Boolean(row?.archivedAt)
}

export async function assertExamResultsWritable(examId: number, executor: Executor = db) {
  if (await isExamArchived(examId, executor)) throw new ArchivedExamLockedError(examId)
}
