// Carrega o painel da recuperação (01/12/2026). Regras em ./recoveryDashboardModel.ts.
//
// Visão do colégio inteiro para qualquer cargo (professor, coordenação,
// direção — decisão do Eduardo): só números agregados, a resposta não leva
// nome, e-mail nem id do Classroom dos alunos.

import { and, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm'
import { db } from '@/db/client'
import { examCorrections, generatedExams, recoveryRounds, recoveryStudents } from '@/db/schema'
import { consultarSituacoesAee } from './harmohubAee'
import { buildRecoveryDashboardEntries, classLetterFromLabel, type RecoveryAeeSituation, type RecoveryDashboardEntry, type RecoverySalaHint } from './recoveryDashboardModel'

export type RecoveryDashboardPayload = {
  entries: RecoveryDashboardEntry[]
  generatedAt: string
}

export async function loadRecoveryDashboard(): Promise<RecoveryDashboardPayload> {
  const rows = await db.select({
    roundId: recoveryRounds.id,
    roundStatus: recoveryRounds.status,
    createdBy: recoveryRounds.createdBy,
    classLabel: recoveryRounds.classLabel,
    segment: recoveryRounds.segment,
    gradeYear: recoveryRounds.gradeYear,
    academicYear: recoveryRounds.academicYear,
    bimester: recoveryRounds.bimester,
    semester: recoveryRounds.semester,
    subject: recoveryRounds.subject,
    classroomStudentId: recoveryStudents.classroomStudentId,
    studentName: recoveryStudents.studentName,
    studentStatus: recoveryStudents.status,
    hasAeeAdaptation: sql<boolean>`${recoveryStudents.aeeAdaptation} is not null`,
  }).from(recoveryStudents)
    .innerJoin(recoveryRounds, eq(recoveryStudents.roundId, recoveryRounds.id))
    .where(ne(recoveryStudents.status, 'removido'))

  // Quem já tem prova adaptada é AEE; os demais são conferidos no Harmohub
  // (o nome só vai para o Harmohub, nunca para a resposta).
  const adapted = new Set(rows.filter(row => row.hasAeeAdaptation).map(row => row.classroomStudentId))
  const toCheck = [...new Map(rows.filter(row => !adapted.has(row.classroomStudentId))
    .map(row => [row.classroomStudentId, { classroomStudentId: row.classroomStudentId, name: row.studentName }])).values()]
  const aee: Map<string, RecoveryAeeSituation> = toCheck.length ? await consultarSituacoesAee(toCheck) : new Map()

  return {
    entries: buildRecoveryDashboardEntries(rows, aee, await salaHints(rows.map(row => row.classroomStudentId))),
    generatedAt: new Date().toISOString(),
  }
}

/**
 * Nem todo nome de turma do Classroom traz a letra ("Ciências · 8º ano EF").
 * Para esses alunos, a sala sai das provas regulares que eles fizeram em
 * turmas cuja letra já é conhecida pelo nome de algum lote de recuperação.
 */
async function salaHints(studentIds: string[]): Promise<RecoverySalaHint[]> {
  const ids = [...new Set(studentIds)]
  if (!ids.length) return []
  const rounds = await db.select({ courseId: recoveryRounds.classroomCourseId, classLabel: recoveryRounds.classLabel, gradeYear: recoveryRounds.gradeYear })
    .from(recoveryRounds)
  const courseLetter = new Map<string, string>()
  for (const round of rounds) {
    const letter = classLetterFromLabel(round.classLabel, round.gradeYear)
    if (letter) courseLetter.set(round.courseId, letter)
  }
  if (!courseLetter.size) return []
  const courses = await db.selectDistinct({
    classroomStudentId: examCorrections.classroomStudentId, courseId: generatedExams.classroomCourseId,
    segment: generatedExams.segment, gradeYear: generatedExams.gradeYear, academicYear: generatedExams.academicYear,
  }).from(examCorrections)
    .innerJoin(generatedExams, eq(examCorrections.examId, generatedExams.id))
    .where(and(inArray(examCorrections.classroomStudentId, ids), isNotNull(generatedExams.classroomCourseId)))
  return courses.flatMap(course => {
    const letter = course.courseId ? courseLetter.get(course.courseId) : undefined
    return letter && course.classroomStudentId ? [{ ...course, classroomStudentId: course.classroomStudentId, letter }] : []
  })
}
