import { and, asc, eq, inArray, ne } from 'drizzle-orm'
import { db } from '@/db/client'
import { examCorrections, recoveryRounds, recoveryStudents } from '@/db/schema'
import {
  assembleHarmohubNotas,
  scoreToDecimal,
  type CorrectionForHarmohub,
  type RoundForHarmohub,
  type StudentForHarmohub,
} from './harmohubRecovery'
import { periodLabel } from './recoveryPlan'
import { RecoveryError } from './recoveryService'

// Leitura PURA da recuperação (issue #54): consulta de lotes e provas para a
// secretaria/Harmohub, autenticada por chave de integração e SEM sessão de
// navegador. Nenhuma função deste módulo grava no banco — em particular não
// marca o lote nem as provas como `impresso` (o `markPrinted` só existe no
// fluxo de download do PDF).

export type RecoveryReadLot = {
  id: number
  turma: string
  disciplina: string
  periodo: string
  segment: string
  serie: number
  status: string
  total: number
  revisados: number
  pendentes: number
}

export type RecoveryReadExam = {
  aluno: string
  alunoGoogleId: string
  status: 'pendente' | 'revisado' | null
  presenca: 'presente' | 'ausente' | null
  nota: number | null
}

export async function readRecoveryRounds(anoLetivo: number) {
  const rounds = await db
    .select({
      id: recoveryRounds.id,
      classroomCourseId: recoveryRounds.classroomCourseId,
      classLabel: recoveryRounds.classLabel,
      segment: recoveryRounds.segment,
      gradeYear: recoveryRounds.gradeYear,
      subject: recoveryRounds.subject,
      bimester: recoveryRounds.bimester,
      semester: recoveryRounds.semester,
      status: recoveryRounds.status,
    })
    .from(recoveryRounds)
    .where(eq(recoveryRounds.academicYear, anoLetivo))
    .orderBy(asc(recoveryRounds.classLabel), asc(recoveryRounds.subject))

  if (rounds.length === 0) return { anoLetivo, totalLotes: 0, lotes: [] }

  const roundIds = rounds.map((round) => round.id)
  const students = await db
    .select({
      roundId: recoveryStudents.roundId,
      classroomStudentId: recoveryStudents.classroomStudentId,
      studentName: recoveryStudents.studentName,
      examId: recoveryStudents.examId,
    })
    .from(recoveryStudents)
    .where(and(inArray(recoveryStudents.roundId, roundIds), ne(recoveryStudents.status, 'removido')))

  const examIds = students.map((student) => student.examId).filter((id): id is number => id != null)
  const corrections = examIds.length
    ? await db
        .select({
          examId: examCorrections.examId,
          classroomStudentId: examCorrections.classroomStudentId,
          status: examCorrections.status,
          attendanceStatus: examCorrections.attendanceStatus,
          scoreResult: examCorrections.scoreResult,
          updatedAt: examCorrections.updatedAt,
        })
        .from(examCorrections)
        .where(inArray(examCorrections.examId, examIds))
    : []

  // Reusa a regra pura do emissor: "revisados" = correção revisada + presente +
  // nota 0–10 (exatamente o que o Harmohub receberia); "pendentes" = o resto.
  const { resumo } = assembleHarmohubNotas({
    rounds: rounds as RoundForHarmohub[],
    students: students as StudentForHarmohub[],
    corrections: corrections as CorrectionForHarmohub[],
  })
  const resumoByRound = new Map(resumo.map((item) => [item.loteId, item]))

  const lotes: RecoveryReadLot[] = rounds.map((round) => {
    const item = resumoByRound.get(round.id)
    return {
      id: round.id,
      turma: round.classLabel,
      disciplina: round.subject,
      periodo: periodLabel(round.bimester, round.semester),
      segment: round.segment,
      serie: round.gradeYear,
      status: round.status,
      total: item?.total ?? 0,
      revisados: item?.enviados ?? 0,
      pendentes: item?.pendentes ?? 0,
    }
  })

  return { anoLetivo, totalLotes: lotes.length, lotes }
}

export async function readRecoveryRoundExams(roundId: number) {
  const rounds = await db
    .select({
      id: recoveryRounds.id,
      classLabel: recoveryRounds.classLabel,
      subject: recoveryRounds.subject,
      segment: recoveryRounds.segment,
      gradeYear: recoveryRounds.gradeYear,
      bimester: recoveryRounds.bimester,
      semester: recoveryRounds.semester,
      status: recoveryRounds.status,
    })
    .from(recoveryRounds)
    .where(eq(recoveryRounds.id, roundId))

  const round = rounds[0]
  if (!round) throw new RecoveryError('Lote de recuperação não encontrado.', 404)

  const students = await db
    .select({
      classroomStudentId: recoveryStudents.classroomStudentId,
      studentName: recoveryStudents.studentName,
      examId: recoveryStudents.examId,
    })
    .from(recoveryStudents)
    .where(and(eq(recoveryStudents.roundId, roundId), ne(recoveryStudents.status, 'removido')))
    .orderBy(asc(recoveryStudents.studentName))

  const examIds = students.map((student) => student.examId).filter((id): id is number => id != null)
  const corrections = examIds.length
    ? await db
        .select({
          examId: examCorrections.examId,
          classroomStudentId: examCorrections.classroomStudentId,
          status: examCorrections.status,
          attendanceStatus: examCorrections.attendanceStatus,
          scoreResult: examCorrections.scoreResult,
          updatedAt: examCorrections.updatedAt,
        })
        .from(examCorrections)
        .where(inArray(examCorrections.examId, examIds))
    : []

  // Correção mais recente por prova E aluno (mesma chave composta usada na emissão).
  const correctionKey = (examId: number, classroomStudentId: string | null) =>
    `${examId}:${classroomStudentId ?? ''}`
  const latestByExamAndStudent = new Map<string, CorrectionForHarmohub>()
  for (const correction of corrections) {
    const key = correctionKey(correction.examId, correction.classroomStudentId)
    const previous = latestByExamAndStudent.get(key)
    const currentTime = correction.updatedAt?.getTime() ?? 0
    const previousTime = previous?.updatedAt?.getTime() ?? 0
    if (!previous || currentTime >= previousTime) latestByExamAndStudent.set(key, correction)
  }

  const alunos: RecoveryReadExam[] = students.map((student) => {
    const correction =
      student.examId != null
        ? latestByExamAndStudent.get(correctionKey(student.examId, student.classroomStudentId))
        : undefined
    return {
      aluno: student.studentName,
      alunoGoogleId: student.classroomStudentId ?? '',
      status: correction?.status ?? null,
      presenca: correction?.attendanceStatus ?? null,
      nota: correction?.status === 'revisado' ? scoreToDecimal(correction.scoreResult) : null,
    }
  })

  return {
    lote: {
      id: round.id,
      turma: round.classLabel,
      disciplina: round.subject,
      periodo: periodLabel(round.bimester, round.semester),
      segment: round.segment,
      serie: round.gradeYear,
      status: round.status,
    },
    totalAlunos: alunos.length,
    alunos,
  }
}
