import { NextResponse } from 'next/server'
import { and, eq, exists, inArray, isNull, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { db } from '@/db/client'
import { generatedExams, recoveryRounds, recoveryStudents, users } from '@/db/schema'
import { isStaffSuperuser } from '@/lib/auth/roles'
import { ARCHIVED_RESULTS_LOCKED_MESSAGE } from '@/lib/exams/archivedExamLock'

export const CORRECTABLE_STATUSES = ['aplicado', 'parcialmente_corrigida', 'corrigido']

export function canCorrectExam(exam: Pick<typeof generatedExams.$inferSelect, 'examKind' | 'status' | 'archivedAt'>) {
  return !exam.archivedAt && (CORRECTABLE_STATUSES.includes(exam.status) ||
    (exam.examKind === 'recuperacao' && exam.status === 'impresso'))
}

export { ARCHIVED_RESULTS_LOCKED_MESSAGE }

/**
 * Resultado de aluno é permanente (histórico da vida escolar). Em prova
 * arquivada nenhuma rota altera correção, status ou scan ligado a aluno.
 */
export function archivedResultsLockedResponse(exam: Pick<typeof generatedExams.$inferSelect, 'archivedAt'>) {
  return exam.archivedAt ? NextResponse.json({ error: ARCHIVED_RESULTS_LOCKED_MESSAGE }, { status: 409 }) : null
}

// Prova regular arquivada continua provando que o professor dá aula da
// disciplina na turma: arquivar o ano não pode tirar dele a correção da
// recuperação daquele ano.
const teachingExam = alias(generatedExams, 'teaching_exam')

function teachesRecoverySubject(userId: number) {
  return exists(db.select({ id: teachingExam.id }).from(teachingExam).where(and(
    eq(teachingExam.examKind, 'prova'),
    eq(teachingExam.assignedTo, userId),
    eq(teachingExam.classroomCourseId, recoveryRounds.classroomCourseId),
    eq(teachingExam.academicYear, recoveryRounds.academicYear),
    sql`lower(trim(${teachingExam.subject})) = lower(trim(${recoveryRounds.subject}))`,
  )))
}

/**
 * Prova de recuperação de uma turma em que o professor dá a disciplina. Para
 * leitura de resultado (histórico do aluno): vale também para lote arquivado.
 */
export function recoveryExamTaughtBy(userId: number) {
  return exists(db.select({ id: recoveryStudents.id }).from(recoveryStudents)
    .innerJoin(recoveryRounds, eq(recoveryRounds.id, recoveryStudents.roundId))
    .where(and(eq(recoveryStudents.examId, generatedExams.id), teachesRecoverySubject(userId))))
}

export function listAssignedRecoveryCorrections(userId: number) {
  return db.select({
    examId: generatedExams.id,
    studentName: recoveryStudents.studentName,
    classLabel: recoveryRounds.classLabel,
    subject: recoveryRounds.subject,
  }).from(generatedExams)
    .innerJoin(recoveryStudents, eq(recoveryStudents.examId, generatedExams.id))
    .innerJoin(recoveryRounds, eq(recoveryRounds.id, recoveryStudents.roundId))
    .where(and(
      eq(generatedExams.examKind, 'recuperacao'),
      inArray(generatedExams.status, ['impresso', ...CORRECTABLE_STATUSES] as (typeof generatedExams.$inferSelect)['status'][]),
      isNull(generatedExams.archivedAt),
      isNull(recoveryRounds.archivedAt),
      or(eq(generatedExams.assignedTo, userId), teachesRecoverySubject(userId)),
    ))
    .orderBy(recoveryRounds.classLabel, recoveryRounds.subject, recoveryStudents.studentName)
}

async function canCorrectAssignedRecovery(examId: number, userId: number) {
  const [match] = await db.select({ id: recoveryStudents.id }).from(recoveryStudents)
    .innerJoin(recoveryRounds, eq(recoveryRounds.id, recoveryStudents.roundId))
    .where(and(eq(recoveryStudents.examId, examId), isNull(recoveryRounds.archivedAt), teachesRecoverySubject(userId)))
    .limit(1)
  return Boolean(match)
}

// Compartilhado entre as rotas de correção (route.ts do App Router só pode
// exportar handlers HTTP — helpers precisam morar fora daquele arquivo).
export async function loadExamAndAuthorize(examId: number, userEmail: string) {
  const currentUser = await db.query.users.findFirst({ where: eq(users.email, userEmail) })
  if (!currentUser) return { error: NextResponse.json({ error: 'Usuário não encontrado' }, { status: 401 }) } as const

  const exam = await db.query.generatedExams.findFirst({ where: eq(generatedExams.id, examId) })
  if (!exam) return { error: NextResponse.json({ error: 'Prova não encontrada' }, { status: 404 }) } as const

  const isCoordenacao = isStaffSuperuser(currentUser.role)
  const isAssignee = exam.assignedTo === currentUser.id
  // A atividade é do professor que a criou: ele imprime, aplica e corrige.
  const isOwnActivity = exam.examKind === 'atividade' && exam.createdBy === currentUser.id
  if (!isCoordenacao && !isAssignee && !isOwnActivity &&
      !(exam.examKind === 'recuperacao' && !exam.archivedAt && await canCorrectAssignedRecovery(exam.id, currentUser.id))) {
    return { error: NextResponse.json({ error: 'Você não tem permissão pra corrigir essa prova.' }, { status: 403 }) } as const
  }

  return { currentUser, exam } as const
}
