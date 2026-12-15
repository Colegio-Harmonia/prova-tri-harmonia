// Arquivamento em lote de um ano letivo (14/12/2026).
//
// Regra de negócio: arquivar tira a PROVA da visão ativa (Provas, painéis
// operacionais). Os RESULTADOS nunca saem de vista: este módulo não escreve em
// exam_corrections nem em nenhuma tabela de resultado, e os relatórios
// (Desempenho, domínio, trajetória, Teia, recuperação) não filtram por
// arquivamento. O lote grava archive_reason = 'encerramento_ano_letivo', o que
// permite desfazer só ele, sem mexer nas provas arquivadas à mão.
//
// Ficam de fora (continuam ativas) as provas em que ainda há trabalho, porque
// prova arquivada fica só para leitura:
// - correção em andamento: status aplicado/parcialmente_corrigida ou alguma
//   correção pendente de aluno presente;
// - prova de recuperação de um lote ainda não arquivado.
//
// O encerramento do ano pela Direção (academicYearClosing.ts) usa o mesmo lote
// e o mesmo motivo, mas arquiva também as provas com correção em andamento: a
// Direção já decidiu que o ano acabou. Só a recuperação aberta continua ativa.

import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import { db } from '@/db/client'
import { administrativeAudit, examCorrections, generatedExams, recoveryRounds, recoveryStudents, type ExamArchiveReason, type ExamKind } from '@/db/schema'
import { getCurrentAcademicYear } from '@/lib/settings/academicYearSettings'

export const YEAR_ARCHIVE_REASON: ExamArchiveReason = 'encerramento_ano_letivo'
const IN_CORRECTION_STATUSES = ['aplicado', 'parcialmente_corrigida'] as const
const ID_BATCH = 1000

type Executor = Pick<typeof db, 'select' | 'selectDistinct'>
type Writer = Pick<typeof db, 'update' | 'insert'>

export type AcademicYearArchivePlan = {
  academicYear: number
  /** Provas que o lote vai arquivar. */
  toArchive: number[]
  /** Provas que ficam ativas, com o motivo. */
  kept: { inCorrection: number[]; activeRecovery: number[] }
  /** Provas com correção em andamento que o lote arquiva mesmo assim (só no encerramento do ano). */
  archivedInCorrection: number[]
  alreadyArchived: number
  byKind: Partial<Record<ExamKind, number>>
  byStatus: Record<string, number>
  /** Resultados ligados às provas do lote; continuam nos relatórios. */
  preservedResults: { corrections: number; reviewed: number }
}

export class AcademicYearArchiveError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

export function assertAcademicYear(value: unknown): number {
  const year = Number(value)
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new AcademicYearArchiveError('Ano letivo inválido.')
  return year
}

/**
 * Só ano já encerrado pode ser arquivado: o vigente (e um futuro) ainda tem
 * provas em uso. Para arquivar 2026, a coordenação primeiro define 2027 como
 * vigente em Configurações.
 */
export function yearArchiveBlockedReason(academicYear: number, currentAcademicYear: number): string | null {
  if (academicYear < currentAcademicYear) return null
  if (academicYear === currentAcademicYear) {
    return `${academicYear} é o ano letivo vigente. Para arquivar as provas de ${academicYear}, primeiro defina ${academicYear + 1} como ano vigente em Configurações.`
  }
  return `${academicYear} ainda não começou: o ano letivo vigente é ${currentAcademicYear}.`
}

/** Texto que a coordenação digita para confirmar. */
export function archiveConfirmationText(academicYear: number) {
  return `ARQUIVAR ${academicYear}`
}

function chunks<T>(items: T[]) {
  const result: T[][] = []
  for (let start = 0; start < items.length; start += ID_BATCH) result.push(items.slice(start, start + ID_BATCH))
  return result
}

async function idsWhere(executor: Executor, ids: number[], query: (batch: number[]) => Promise<Array<{ examId: number | null }>>) {
  const found = new Set<number>()
  for (const batch of chunks(ids)) for (const row of await query(batch)) if (row.examId !== null) found.add(row.examId)
  return found
}

export type AcademicYearArchiveOptions = {
  /** false no encerramento do ano: a prova em correção também vai para Arquivadas. */
  keepInCorrection?: boolean
}

export async function planAcademicYearArchive(academicYear: number, executor: Executor = db, options: AcademicYearArchiveOptions = {}): Promise<AcademicYearArchivePlan> {
  const keepInCorrection = options.keepInCorrection ?? true
  const exams = await executor.select({ id: generatedExams.id, examKind: generatedExams.examKind, status: generatedExams.status, archivedAt: generatedExams.archivedAt })
    .from(generatedExams).where(eq(generatedExams.academicYear, academicYear))
  const active = exams.filter((exam) => !exam.archivedAt)
  const activeIds = active.map((exam) => exam.id)

  const withPendingCorrection = await idsWhere(executor, activeIds, (batch) => executor.selectDistinct({ examId: examCorrections.examId })
    .from(examCorrections)
    .where(and(inArray(examCorrections.examId, batch), eq(examCorrections.status, 'pendente'), eq(examCorrections.attendanceStatus, 'presente'))))
  const recoveryIds = active.filter((exam) => exam.examKind === 'recuperacao').map((exam) => exam.id)
  const inActiveRecovery = await idsWhere(executor, recoveryIds, (batch) => executor.selectDistinct({ examId: recoveryStudents.examId })
    .from(recoveryStudents)
    .innerJoin(recoveryRounds, eq(recoveryRounds.id, recoveryStudents.roundId))
    .where(and(inArray(recoveryStudents.examId, batch), isNull(recoveryRounds.archivedAt))))

  const plan: AcademicYearArchivePlan = {
    academicYear,
    toArchive: [],
    kept: { inCorrection: [], activeRecovery: [] },
    archivedInCorrection: [],
    alreadyArchived: exams.length - active.length,
    byKind: {},
    byStatus: {},
    preservedResults: { corrections: 0, reviewed: 0 },
  }
  for (const exam of active) {
    if (exam.examKind === 'recuperacao' && inActiveRecovery.has(exam.id)) { plan.kept.activeRecovery.push(exam.id); continue }
    const inCorrection = (IN_CORRECTION_STATUSES as readonly string[]).includes(exam.status) || withPendingCorrection.has(exam.id)
    if (inCorrection && keepInCorrection) { plan.kept.inCorrection.push(exam.id); continue }
    if (inCorrection) plan.archivedInCorrection.push(exam.id)
    plan.toArchive.push(exam.id)
    plan.byKind[exam.examKind] = (plan.byKind[exam.examKind] ?? 0) + 1
    plan.byStatus[exam.status] = (plan.byStatus[exam.status] ?? 0) + 1
  }

  for (const batch of chunks(plan.toArchive)) {
    const [row] = await executor.select({
      corrections: sql<number>`count(*)::int`,
      reviewed: sql<number>`count(*) filter (where ${examCorrections.status} = 'revisado')::int`,
    }).from(examCorrections).where(inArray(examCorrections.examId, batch))
    plan.preservedResults.corrections += row?.corrections ?? 0
    plan.preservedResults.reviewed += row?.reviewed ?? 0
  }
  return plan
}

/** Arquiva as provas do lote numa transação já aberta. */
export async function archivePlannedExams(tx: Writer, plan: AcademicYearArchivePlan, actorId: number) {
  const archivedAt = new Date()
  for (const batch of chunks(plan.toArchive)) {
    await tx.update(generatedExams)
      .set({ archivedAt, archivedBy: actorId, archiveReason: YEAR_ARCHIVE_REASON })
      .where(and(inArray(generatedExams.id, batch), isNull(generatedExams.archivedAt)))
  }
}

/** Desfaz o lote do ano numa transação já aberta; devolve as provas restauradas. */
export async function restoreYearBatch(tx: Writer, academicYear: number) {
  const restored = await tx.update(generatedExams)
    .set({ archivedAt: null, archivedBy: null, archiveReason: null })
    .where(and(
      eq(generatedExams.academicYear, academicYear),
      eq(generatedExams.archiveReason, YEAR_ARCHIVE_REASON),
      isNotNull(generatedExams.archivedAt),
    ))
    .returning({ id: generatedExams.id })
  return restored.map((row) => row.id)
}

export async function archiveAcademicYear(academicYear: number, actorId: number) {
  const blocked = yearArchiveBlockedReason(academicYear, await getCurrentAcademicYear())
  if (blocked) throw new AcademicYearArchiveError(blocked, 409)
  return db.transaction(async (tx) => {
    // Recalcula dentro da transação: o que vale é o estado no momento do clique,
    // não o da prévia que a pessoa viu antes.
    const plan = await planAcademicYearArchive(academicYear, tx)
    await archivePlannedExams(tx, plan, actorId)
    await tx.insert(administrativeAudit).values({
      action: 'academic_year_archived',
      actorId,
      previousValue: null,
      nextValue: {
        academicYear,
        archivedExamIds: plan.toArchive,
        keptInCorrection: plan.kept.inCorrection,
        keptActiveRecovery: plan.kept.activeRecovery,
        preservedResults: plan.preservedResults,
      },
    })
    return plan
  })
}

/** Situação de cada ano letivo, para a tela escolher o ano e saber se há lote para desfazer. */
export async function academicYearArchiveOverview() {
  const rows = await db.select({
    academicYear: generatedExams.academicYear,
    active: sql<number>`count(*) filter (where ${generatedExams.archivedAt} is null)::int`,
    archived: sql<number>`count(*) filter (where ${generatedExams.archivedAt} is not null)::int`,
    yearBatch: sql<number>`count(*) filter (where ${generatedExams.archivedAt} is not null and ${generatedExams.archiveReason} = ${YEAR_ARCHIVE_REASON})::int`,
  }).from(generatedExams).groupBy(generatedExams.academicYear).orderBy(generatedExams.academicYear)
  return rows
}

/** Desfaz só o lote de ano letivo; provas arquivadas à mão continuam arquivadas. */
export async function restoreAcademicYear(academicYear: number, actorId: number) {
  return db.transaction(async (tx) => {
    const restoredExamIds = await restoreYearBatch(tx, academicYear)
    await tx.insert(administrativeAudit).values({
      action: 'academic_year_restored',
      actorId,
      previousValue: { academicYear, archiveReason: YEAR_ARCHIVE_REASON },
      nextValue: { academicYear, restoredExamIds },
    })
    return { academicYear, restored: restoredExamIds.length }
  })
}
