import { publishedRecoveryExam } from '@/lib/recovery/publication'
import { and, eq, isNull, not } from 'drizzle-orm'
import { db } from '@/db/client'
import { generatedExams, recoveryRounds, recoveryStudents } from '@/db/schema'
import { changeRecoveryAee } from '@/lib/recovery/aeeService'
import { consultarSituacoesAee } from '@/lib/recovery/harmohubAee'

const retryAfter = new Map<string, number>()
async function processPending() {
  const rows = await db.select({ round: recoveryRounds, id: recoveryStudents.id, exam: recoveryStudents.examId,
    classroomStudentId: recoveryStudents.classroomStudentId, name: recoveryStudents.studentName })
    .from(recoveryStudents).innerJoin(recoveryRounds, eq(recoveryRounds.id, recoveryStudents.roundId))
    .innerJoin(generatedExams, eq(generatedExams.id, recoveryStudents.examId))
    .where(and(not(publishedRecoveryExam), eq(recoveryRounds.status, 'aberto'), eq(recoveryStudents.status, 'gerada'), isNull(recoveryStudents.aeeAdaptation)))
  const now = Date.now()
  for (const [key, until] of retryAfter) if (until <= now) retryAfter.delete(key)
  const pending = rows.filter(row => !retryAfter.has(row.id + '/' + row.exam))
  const statuses = await consultarSituacoesAee(pending)
  for (const row of pending) {
    const key = row.id + '/' + row.exam
    if (statuses.get(row.classroomStudentId) !== 'aee') {
      retryAfter.set(key, Date.now() + 60000)
      continue
    }
    try {
      await changeRecoveryAee(row.round, row.id, { action: 'adaptar' })
      console.info('Adaptação pronta', row.round.id, row.id)
    } catch (error) {
      console.warn('Adaptação pendente', row.round.id, row.id, error instanceof Error ? error.name : 'erro')
      retryAfter.set(key, Date.now() + 300000)
    }
  }
}
async function main() {
  for (;;) {
    try { await processPending() } catch { console.error('Falha ao consultar a fila de adaptação') }
    await new Promise(resolve => setTimeout(resolve, 10000))
  }
}
void main()
