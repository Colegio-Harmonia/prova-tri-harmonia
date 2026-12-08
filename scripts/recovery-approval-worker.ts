import { and, eq, sql } from 'drizzle-orm'
import { setTimeout as delay } from 'node:timers/promises'
import { db } from '@/db/client'
import { recoveryRounds, users } from '@/db/schema'
import { RecoveryError, approveRound } from '@/lib/recovery/recoveryService'
import { isStaffSuperuser } from '@/lib/auth/roles'

let stopping = false
process.once('SIGTERM', () => { stopping = true })
process.once('SIGINT', () => { stopping = true })

async function processNext() {
  const [round] = await db.select().from(recoveryRounds).where(and(
    eq(recoveryRounds.status, 'em_aprovacao'),
    sql`${recoveryRounds.approvalJob}->>'state' = 'pendente'`,
    sql`${recoveryRounds.approvalJob}->>'runAt' <= ${new Date().toISOString()}`,
  )).orderBy(sql`${recoveryRounds.approvalJob}->>'runAt'`, recoveryRounds.id).limit(1)
  if (!round?.approvalJob) return false
  const job = round.approvalJob
  const user = await db.query.users.findFirst({ where: eq(users.id, job.requestedBy), columns: { id: true, active: true, role: true } })
  if (!user?.active || !isStaffSuperuser(user.role)) {
    await db.update(recoveryRounds).set({ approvalJob: { ...job, state: 'erro', error: 'A conta que solicitou a aprovação perdeu a permissão. Peça à coordenação para aprovar novamente.' } })
      .where(and(eq(recoveryRounds.id, round.id), eq(recoveryRounds.status, 'em_aprovacao'), sql`${recoveryRounds.approvalJob}->>'id' = ${job.id}`))
    return true
  }
  try {
    const result = await approveRound(round, user, job.id)
    console.info('[aprovação recuperação]', round.id, result.approved ? 'aprovado' : 'documentos pendentes')
  } catch (error) {
    const attempts = job.attempts + 1
    const retry = !(error instanceof RecoveryError) && attempts < 5
    const runAt = new Date(Date.now() + Math.min(4, 2 ** (attempts - 1)) * 60_000).toISOString()
    await db.update(recoveryRounds).set({
      approvalJob: { ...job, attempts, runAt, state: retry ? 'pendente' : 'erro',
        error: retry ? undefined : 'Não foi possível concluir a aprovação. Atualize o lote e tente novamente.' },
      updatedAt: new Date(),
    }).where(and(eq(recoveryRounds.id, round.id), eq(recoveryRounds.status, 'em_aprovacao'),
      sql`${recoveryRounds.approvalJob}->>'id' = ${job.id}`,
      sql`(${recoveryRounds.approvalJob}->>'attempts')::int = ${job.attempts}`))
    console.error('[aprovação recuperação] erro no lote', round.id, error instanceof Error ? error.message : 'erro')
  }
  return true
}

async function main() {
  while (!stopping) {
    try {
      if (!await processNext()) await delay(4_000)
    } catch (error) {
      console.error('[aprovação recuperação] erro ao consultar fila', error instanceof Error ? error.message : 'erro')
      await delay(10_000)
    }
  }
  process.exit(0)
}
void main()
