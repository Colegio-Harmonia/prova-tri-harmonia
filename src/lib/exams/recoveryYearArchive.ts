// Arquivar a recuperação de um ano letivo já encerrado (16/12/2026).
//
// O encerramento do ano deixa de fora as provas de recuperação de lotes ainda
// não arquivados, porque a recuperação costuma terminar depois. Quando a
// Direção decide que ela acabou, este módulo arquiva de uma vez, numa
// transação, todos os lotes do ano (recovery_rounds.archived_at) e as provas
// ativas deles (archive_reason = 'encerramento_recuperacao').
//
// Regra de negócio: só a prova e o lote saem da visão ativa. Nada aqui escreve
// em exam_corrections ou em outra tabela de resultado. As notas de recuperação
// continuam no histórico do aluno, nos relatórios e no boletim do Hub (o envio
// e a leitura do Hub não filtram lote arquivado). Correções ainda pendentes
// ficam como estão, só para leitura; a prévia mostra quantas são.
//
// Desarquivar desfaz exatamente o que a auditoria registrou: os lotes e as
// provas daquele clique. Lotes arquivados antes, por outro caminho, continuam
// arquivados. O motivo próprio separa este lote do lote do ano: reabrir o ano
// não mexe na recuperação, e desarquivar a recuperação não mexe no ano.

import { and, count, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import { db } from '@/db/client'
import { administrativeAudit, examCorrections, generatedExams, generationJobs, recoveryRounds, recoveryStudents, users, type ExamArchiveReason } from '@/db/schema'
import { readCurrentAcademicYear } from '@/lib/settings/academicYearSettings'
import { AcademicYearArchiveError } from './academicYearArchive'
import { recoveryArchiveConfirmationText } from './recoveryConfirmation'

export { recoveryArchiveConfirmationText, sameConfirmation } from './recoveryConfirmation'

export const RECOVERY_ARCHIVE_REASON: ExamArchiveReason = 'encerramento_recuperacao'
export const RECOVERY_YEAR_ARCHIVED_ACTION = 'recovery_year_archived'
export const RECOVERY_YEAR_RESTORED_ACTION = 'recovery_year_restored'
// Mesma chave do encerramento do ano: as duas operações nunca correm juntas.
const LOCK = sql`select pg_advisory_xact_lock(hashtext('prova-tri:encerramento-ano-letivo'))`
const BUSY_JOB_STATUSES = ['pendente', 'gerando'] as const

type Reader = Pick<typeof db, 'select' | 'selectDistinct'>

/** Por que a recuperação do ano não pode ser arquivada agora (null quando pode). */
export function recoveryArchiveBlockedReason(academicYear: number, currentAcademicYear: number, busyRounds: number): string | null {
  if (academicYear >= currentAcademicYear) {
    return `Só dá para arquivar a recuperação de um ano já encerrado. O ano vigente é ${currentAcademicYear}.`
  }
  if (busyRounds > 0) {
    return busyRounds === 1
      ? '1 lote ainda tem prova sendo gerada ou aprovação em andamento. Espere terminar e tente de novo.'
      : `${busyRounds} lotes ainda têm prova sendo gerada ou aprovação em andamento. Espere terminar e tente de novo.`
  }
  return null
}

export type RecoveryArchivePlan = {
  roundIds: number[]
  roundsByStatus: Record<string, number>
  examIds: number[]
  busyRoundIds: number[]
  pendingCorrections: number
  preservedResults: { corrections: number; reviewed: number }
}

export async function planRecoveryArchive(academicYear: number, executor: Reader = db): Promise<RecoveryArchivePlan> {
  const rounds = await executor.select({ id: recoveryRounds.id, status: recoveryRounds.status, approvalJob: recoveryRounds.approvalJob })
    .from(recoveryRounds)
    .where(and(eq(recoveryRounds.academicYear, academicYear), isNull(recoveryRounds.archivedAt)))
  const roundIds = rounds.map((round) => round.id)
  const plan: RecoveryArchivePlan = { roundIds, roundsByStatus: {}, examIds: [], busyRoundIds: [], pendingCorrections: 0, preservedResults: { corrections: 0, reviewed: 0 } }
  for (const round of rounds) plan.roundsByStatus[round.status] = (plan.roundsByStatus[round.status] ?? 0) + 1
  if (!roundIds.length) return plan

  const busy = new Set(rounds.filter((round) => round.approvalJob?.state === 'pendente').map((round) => round.id))
  const [exams, generating] = await Promise.all([
    executor.selectDistinct({ examId: recoveryStudents.examId }).from(recoveryStudents)
      .innerJoin(generatedExams, eq(generatedExams.id, recoveryStudents.examId))
      .where(and(inArray(recoveryStudents.roundId, roundIds), isNull(generatedExams.archivedAt))),
    executor.selectDistinct({ roundId: recoveryStudents.roundId }).from(recoveryStudents)
      .innerJoin(generationJobs, eq(generationJobs.id, recoveryStudents.jobId))
      .where(and(inArray(recoveryStudents.roundId, roundIds), inArray(generationJobs.status, [...BUSY_JOB_STATUSES]))),
  ])
  for (const row of generating) busy.add(row.roundId)
  plan.busyRoundIds = [...busy].sort((a, b) => a - b)
  plan.examIds = exams.map((row) => row.examId).filter((id): id is number => id !== null).sort((a, b) => a - b)
  if (!plan.examIds.length) return plan

  const [results] = await executor.select({
    corrections: count(),
    reviewed: sql<number>`count(*) filter (where ${examCorrections.status} = 'revisado')::int`,
    pending: sql<number>`count(*) filter (where ${examCorrections.status} = 'pendente' and ${examCorrections.attendanceStatus} = 'presente')::int`,
  }).from(examCorrections).where(inArray(examCorrections.examId, plan.examIds))
  plan.preservedResults = { corrections: results?.corrections ?? 0, reviewed: results?.reviewed ?? 0 }
  plan.pendingCorrections = results?.pending ?? 0
  return plan
}

type LastRecoveryAction = { action: string; at: Date; by: string | null; nextValue: Record<string, unknown> }

/** A última vez que este botão arquivou ou desarquivou a recuperação do ano. */
async function lastRecoveryAction(academicYear: number, executor: Reader = db): Promise<LastRecoveryAction | null> {
  const [latest] = await executor.select({ action: administrativeAudit.action, nextValue: administrativeAudit.nextValue, createdAt: administrativeAudit.createdAt, actorName: users.name })
    .from(administrativeAudit)
    .leftJoin(users, eq(users.id, administrativeAudit.actorId))
    .where(and(
      inArray(administrativeAudit.action, [RECOVERY_YEAR_ARCHIVED_ACTION, RECOVERY_YEAR_RESTORED_ACTION]),
      sql`${administrativeAudit.nextValue}->>'academicYear' = ${String(academicYear)}`,
    ))
    .orderBy(desc(administrativeAudit.createdAt), desc(administrativeAudit.id))
    .limit(1)
  if (!latest) return null
  return { action: latest.action, at: latest.createdAt, by: latest.actorName ?? null, nextValue: (latest.nextValue ?? {}) as Record<string, unknown> }
}

const idList = (value: unknown) => Array.isArray(value) ? value.filter((id): id is number => Number.isInteger(id)) : []

export type RecoveryArchiveState = {
  academicYear: number
  blockedReason: string | null
  rounds: number
  roundsByStatus: Record<string, number>
  exams: number
  pendingCorrections: number
  preservedResults: RecoveryArchivePlan['preservedResults']
  confirmationText: string
  /** O último arquivamento feito por este botão, se ainda não foi desfeito. */
  archived: { archivedAt: string; archivedBy: string | null; rounds: number; exams: number } | null
}

/** Situação da recuperação de um ano encerrado; null quando não há nada a fazer. */
export async function recoveryArchiveState(academicYear: number, currentAcademicYear: number): Promise<RecoveryArchiveState | null> {
  const [plan, last] = await Promise.all([planRecoveryArchive(academicYear), lastRecoveryAction(academicYear)])
  const archived = last?.action === RECOVERY_YEAR_ARCHIVED_ACTION
    ? { archivedAt: last.at.toISOString(), archivedBy: last.by, rounds: idList(last.nextValue.archivedRoundIds).length, exams: idList(last.nextValue.archivedExamIds).length }
    : null
  if (!plan.roundIds.length && !archived) return null
  return {
    academicYear,
    blockedReason: recoveryArchiveBlockedReason(academicYear, currentAcademicYear, plan.busyRoundIds.length),
    rounds: plan.roundIds.length,
    roundsByStatus: plan.roundsByStatus,
    exams: plan.examIds.length,
    pendingCorrections: plan.pendingCorrections,
    preservedResults: plan.preservedResults,
    confirmationText: recoveryArchiveConfirmationText(academicYear),
    archived,
  }
}

export async function archiveYearRecovery(academicYear: number, actorId: number) {
  return db.transaction(async (tx) => {
    await tx.execute(LOCK)
    const current = await readCurrentAcademicYear(tx)
    // Trava os lotes do ano antes de olhar a fila: gerar provas e pedir
    // aprovação travam o mesmo lote (recoveryService.ts). Assim, ou o trabalho
    // entrou antes e o lote aparece ocupado, ou ele vê o lote já arquivado.
    await tx.select({ id: recoveryRounds.id }).from(recoveryRounds)
      .where(and(eq(recoveryRounds.academicYear, academicYear), isNull(recoveryRounds.archivedAt)))
      .for('update')
    // Recalcula dentro da transação: vale o estado no momento do clique.
    const plan = await planRecoveryArchive(academicYear, tx)
    const blocked = recoveryArchiveBlockedReason(academicYear, current.year, plan.busyRoundIds.length)
    if (blocked) throw new AcademicYearArchiveError(blocked, 409)
    if (!plan.roundIds.length) throw new AcademicYearArchiveError(`Não há lotes de recuperação de ${academicYear} para arquivar.`, 409)
    const now = new Date()
    await tx.update(recoveryRounds).set({ archivedAt: now })
      .where(and(inArray(recoveryRounds.id, plan.roundIds), isNull(recoveryRounds.archivedAt)))
    if (plan.examIds.length) {
      await tx.update(generatedExams).set({ archivedAt: now, archivedBy: actorId, archiveReason: RECOVERY_ARCHIVE_REASON })
        .where(and(inArray(generatedExams.id, plan.examIds), isNull(generatedExams.archivedAt)))
    }
    await tx.insert(administrativeAudit).values({
      action: RECOVERY_YEAR_ARCHIVED_ACTION,
      actorId,
      previousValue: null,
      nextValue: {
        academicYear,
        archivedRoundIds: plan.roundIds,
        archivedExamIds: plan.examIds,
        roundsByStatus: plan.roundsByStatus,
        pendingCorrections: plan.pendingCorrections,
        preservedResults: plan.preservedResults,
      },
    })
    return { academicYear, rounds: plan.roundIds.length, exams: plan.examIds.length }
  })
}

export async function restoreYearRecovery(academicYear: number, actorId: number) {
  return db.transaction(async (tx) => {
    await tx.execute(LOCK)
    const last = await lastRecoveryAction(academicYear, tx)
    if (last?.action !== RECOVERY_YEAR_ARCHIVED_ACTION) {
      throw new AcademicYearArchiveError(`A recuperação de ${academicYear} não foi arquivada por este botão.`, 409)
    }
    const roundIds = idList(last.nextValue.archivedRoundIds)
    const examIds = idList(last.nextValue.archivedExamIds)
    const restoredRounds = roundIds.length
      ? await tx.update(recoveryRounds).set({ archivedAt: null })
        .where(and(inArray(recoveryRounds.id, roundIds), isNotNull(recoveryRounds.archivedAt)))
        .returning({ id: recoveryRounds.id })
      : []
    const restoredExams = examIds.length
      ? await tx.update(generatedExams).set({ archivedAt: null, archivedBy: null, archiveReason: null })
        .where(and(inArray(generatedExams.id, examIds), eq(generatedExams.archiveReason, RECOVERY_ARCHIVE_REASON), isNotNull(generatedExams.archivedAt)))
        .returning({ id: generatedExams.id })
      : []
    await tx.insert(administrativeAudit).values({
      action: RECOVERY_YEAR_RESTORED_ACTION,
      actorId,
      previousValue: null,
      nextValue: { academicYear, restoredRoundIds: restoredRounds.map((row) => row.id), restoredExamIds: restoredExams.map((row) => row.id) },
    })
    return { academicYear, rounds: restoredRounds.length, exams: restoredExams.length }
  })
}
