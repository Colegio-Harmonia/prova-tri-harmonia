// Encerramento do ano letivo pela Direção (15/12/2026).
//
// Um passo só, numa transação: arquiva as provas, atividades e reforços do ano
// vigente (inclusive os que ainda têm correção em andamento) e grava o ano
// seguinte como vigente. Se algo falhar no meio, nada muda.
//
// Regra de negócio (a mesma do arquivamento em lote): só a PROVA sai da visão
// ativa. Este módulo não escreve em exam_corrections nem em nenhuma tabela de
// resultado; notas, notas TRI e histórico dos alunos continuam nos relatórios.
// Ficam de fora as provas de recuperação de lotes ainda não arquivados: a
// recuperação costuma terminar depois. Quando ela acaba, a Direção arquiva a
// recuperação do ano encerrado no mesmo cartão (recoveryYearArchive.ts).
//
// Reabrir faz o caminho de volta: o ano encerrado volta a ser o vigente e as
// provas do lote voltam à visão ativa. As arquivadas à mão continuam arquivadas.

import { and, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { db } from '@/db/client'
import { administrativeAudit, curriculumPlans, examCorrections, recoveryRounds, users } from '@/db/schema'
import { currentAcademicYearSchema } from '@/lib/settings/academicYear'
import { readCurrentAcademicYear, writeCurrentAcademicYear } from '@/lib/settings/academicYearSettings'
import { AcademicYearArchiveError, archivePlannedExams, planAcademicYearArchive, restoreYearBatch, type AcademicYearArchivePlan } from './academicYearArchive'
import { recoveryArchiveState, type RecoveryArchiveState } from './recoveryYearArchive'

export const ACADEMIC_YEAR_CLOSED_ACTION = 'academic_year_closed'
export const ACADEMIC_YEAR_REOPENED_ACTION = 'academic_year_reopened'
const ID_BATCH = 1000
// Duas pessoas (ou dois cliques) encerrando ao mesmo tempo: a segunda espera a
// primeira terminar e então encontra o ano já trocado.
const CLOSING_LOCK = sql`select pg_advisory_xact_lock(hashtext('prova-tri:encerramento-ano-letivo'))`

/** Texto que a Direção digita para confirmar. */
export function closingConfirmationText(academicYear: number) {
  return `ENCERRAR ${academicYear}`
}

/** Por que o ano não pode ser encerrado agora (null quando pode). */
export function closingBlockedReason(academicYear: number, currentAcademicYear: number, now: Date = new Date()): string | null {
  if (academicYear !== currentAcademicYear) return `Só o ano letivo vigente pode ser encerrado. O vigente é ${currentAcademicYear}.`
  if (currentAcademicYearSchema(now).safeParse(academicYear + 1).success) return null
  return `Só dá para encerrar ${academicYear} a partir de 1º de janeiro de ${academicYear}.`
}

/** Por que o ano não pode ser reaberto agora (null quando pode). */
export function reopenBlockedReason(academicYear: number, current: { year: number; configured: boolean }, now: Date = new Date()): string | null {
  if (!current.configured || current.year !== academicYear + 1) return `Só dá para reabrir o ano anterior ao vigente (${current.year}).`
  if (currentAcademicYearSchema(now).safeParse(academicYear).success) return null
  return `${academicYear} ficou muito para trás para voltar a ser o ano vigente.`
}

function chunks<T>(items: T[]) {
  const result: T[][] = []
  for (let start = 0; start < items.length; start += ID_BATCH) result.push(items.slice(start, start + ID_BATCH))
  return result
}

type Reader = Pick<typeof db, 'select' | 'selectDistinct'>

async function pendingCorrectionCount(executor: Reader, examIds: number[]) {
  let total = 0
  for (const batch of chunks(examIds)) {
    const [row] = await executor.select({ total: count() }).from(examCorrections)
      .where(and(inArray(examCorrections.examId, batch), eq(examCorrections.status, 'pendente'), eq(examCorrections.attendanceStatus, 'presente')))
    total += row?.total ?? 0
  }
  return total
}

export type AcademicYearClosingPreview = {
  academicYear: number
  nextAcademicYear: number
  blockedReason: string | null
  toArchive: number
  byKind: AcademicYearArchivePlan['byKind']
  alreadyArchived: number
  /** Provas que vão para Arquivadas com correção ainda em andamento. */
  inCorrection: { exams: number; pendingCorrections: number }
  /** Provas de recuperação que continuam ativas, e os lotes delas. */
  activeRecovery: { exams: number; rounds: number; roundsByStatus: Record<string, number> }
  preservedResults: AcademicYearArchivePlan['preservedResults']
  nextYearPlans: number
  confirmationText: string
}

export type LastClosing = { academicYear: number; closedAt: string; closedBy: string | null }

export type AcademicYearClosingState = {
  currentAcademicYear: number
  configured: boolean
  closing: AcademicYearClosingPreview
  /** O ano encerrado por último pelo botão, se ainda puder ser reaberto. */
  reopen: (LastClosing & { blockedReason: string | null }) | null
  /** Recuperação do ano anterior ao vigente: arquivar de uma vez, ou desfazer. */
  recovery: RecoveryArchiveState | null
}

async function closingPreview(academicYear: number, currentAcademicYear: number, now: Date): Promise<AcademicYearClosingPreview> {
  const plan = await planAcademicYearArchive(academicYear, db, { keepInCorrection: false })
  const [pendingCorrections, rounds, [plans]] = await Promise.all([
    pendingCorrectionCount(db, plan.archivedInCorrection),
    db.select({ status: recoveryRounds.status, total: count() }).from(recoveryRounds)
      .where(and(eq(recoveryRounds.academicYear, academicYear), isNull(recoveryRounds.archivedAt)))
      .groupBy(recoveryRounds.status),
    db.select({ total: count() }).from(curriculumPlans).where(eq(curriculumPlans.academicYear, academicYear + 1)),
  ])
  return {
    academicYear,
    nextAcademicYear: academicYear + 1,
    blockedReason: closingBlockedReason(academicYear, currentAcademicYear, now),
    toArchive: plan.toArchive.length,
    byKind: plan.byKind,
    alreadyArchived: plan.alreadyArchived,
    inCorrection: { exams: plan.archivedInCorrection.length, pendingCorrections },
    activeRecovery: {
      exams: plan.kept.activeRecovery.length,
      rounds: rounds.reduce((sum, row) => sum + row.total, 0),
      roundsByStatus: Object.fromEntries(rounds.map((row) => [row.status, row.total])),
    },
    preservedResults: plan.preservedResults,
    nextYearPlans: plans?.total ?? 0,
    confirmationText: closingConfirmationText(academicYear),
  }
}

/** O último encerramento feito pelo botão, se depois dele ninguém reabriu. */
async function lastClosing(): Promise<LastClosing | null> {
  const [latest] = await db.select({ action: administrativeAudit.action, nextValue: administrativeAudit.nextValue, createdAt: administrativeAudit.createdAt, actorName: users.name })
    .from(administrativeAudit)
    .leftJoin(users, eq(users.id, administrativeAudit.actorId))
    .where(inArray(administrativeAudit.action, [ACADEMIC_YEAR_CLOSED_ACTION, ACADEMIC_YEAR_REOPENED_ACTION]))
    .orderBy(desc(administrativeAudit.createdAt), desc(administrativeAudit.id))
    .limit(1)
  if (!latest || latest.action !== ACADEMIC_YEAR_CLOSED_ACTION) return null
  const academicYear = Number((latest.nextValue as { academicYear?: unknown } | null)?.academicYear)
  if (!Number.isInteger(academicYear)) return null
  return { academicYear, closedAt: latest.createdAt.toISOString(), closedBy: latest.actorName ?? null }
}

export async function academicYearClosingState(now: Date = new Date()): Promise<AcademicYearClosingState> {
  const current = await readCurrentAcademicYear()
  const [closing, closed, recovery] = await Promise.all([
    closingPreview(current.year, current.year, now),
    lastClosing(),
    recoveryArchiveState(current.year - 1, current.year),
  ])
  const reopen = closed && closed.academicYear === current.year - 1
    ? { ...closed, blockedReason: reopenBlockedReason(closed.academicYear, current, now) }
    : null
  return { currentAcademicYear: current.year, configured: current.configured, closing, reopen, recovery }
}

export async function closeAcademicYear(academicYear: number, actorId: number, now: Date = new Date()) {
  return db.transaction(async (tx) => {
    await tx.execute(CLOSING_LOCK)
    const current = await readCurrentAcademicYear(tx)
    const blocked = closingBlockedReason(academicYear, current.year, now)
    if (blocked) throw new AcademicYearArchiveError(blocked, 409)
    // Recalcula dentro da transação: vale o estado no momento do clique.
    const plan = await planAcademicYearArchive(academicYear, tx, { keepInCorrection: false })
    await archivePlannedExams(tx, plan, actorId)
    await writeCurrentAcademicYear(tx, academicYear + 1, actorId)
    await tx.insert(administrativeAudit).values({
      action: ACADEMIC_YEAR_CLOSED_ACTION,
      actorId,
      previousValue: { currentAcademicYear: current.year, configured: current.configured },
      nextValue: {
        academicYear,
        currentAcademicYear: academicYear + 1,
        archivedExamIds: plan.toArchive,
        archivedInCorrection: plan.archivedInCorrection,
        keptActiveRecovery: plan.kept.activeRecovery,
        preservedResults: plan.preservedResults,
      },
    })
    return { academicYear, currentAcademicYear: academicYear + 1, archived: plan.toArchive.length, keptActiveRecovery: plan.kept.activeRecovery.length }
  })
}

export async function reopenAcademicYear(academicYear: number, actorId: number, now: Date = new Date()) {
  return db.transaction(async (tx) => {
    await tx.execute(CLOSING_LOCK)
    const current = await readCurrentAcademicYear(tx)
    const blocked = reopenBlockedReason(academicYear, current, now)
    if (blocked) throw new AcademicYearArchiveError(blocked, 409)
    const restoredExamIds = await restoreYearBatch(tx, academicYear)
    await writeCurrentAcademicYear(tx, academicYear, actorId)
    await tx.insert(administrativeAudit).values({
      action: ACADEMIC_YEAR_REOPENED_ACTION,
      actorId,
      previousValue: { currentAcademicYear: current.year },
      nextValue: { academicYear, currentAcademicYear: academicYear, restoredExamIds },
    })
    return { academicYear, currentAcademicYear: academicYear, restored: restoredExamIds.length }
  })
}
