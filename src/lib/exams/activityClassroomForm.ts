import { eq } from 'drizzle-orm'
import { db } from '@/db/client'
import { activityClassroomSyncs } from '@/db/schema'

/**
 * Atividade publicada no Google Forms do Classroom antes da troca para o
 * cartão-resposta (14/12/2026). Ela segue o fluxo antigo: as respostas
 * ficam no Forms e a nota total é importada do Classroom.
 */
export async function activityUsesClassroomForm(exam: { id: number; examKind: string }) {
  if (exam.examKind !== 'atividade') return false
  const sync = await db.query.activityClassroomSyncs.findFirst({ where: eq(activityClassroomSyncs.examId, exam.id), columns: { id: true } })
  return Boolean(sync)
}
