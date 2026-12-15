import { and, eq, inArray, or, type SQL } from 'drizzle-orm'
import { db } from '@/db/client'
import { examCorrections, generatedExams, type ExamKind } from '@/db/schema'
import type { Segment } from '@/types/exam'
import { isStaffSuperuser } from '@/lib/auth/roles'
import { recoveryExamTaughtBy } from '@/lib/corrections/authorize'
import { totalGrade } from '@/lib/corrections/totalGrade'
import { officialScoreOf, type OfficialScore } from '@/lib/scoring/officialScore'
import type { CorrectionAnswer } from '@/types/correction'

// Histórico do aluno (Ciclo 5): toda a vida escolar, ano a ano. Resultado de
// aluno nunca é arquivado: avaliação arquivada continua aqui, só marcada.
// Ignora de propósito os filtros de ano, turma e bimestre do Desempenho.
// Reforço ENEM fica de fora: é formativo (mesma regra do Desempenho).

export const HISTORY_EXAM_KINDS = ['prova', 'atividade', 'recuperacao'] as const satisfies readonly ExamKind[]
export type HistoryExamKind = (typeof HISTORY_EXAM_KINDS)[number]

/**
 * - corrigida: correção revisada com o aluno presente;
 * - ausente: falta registrada, sem nota;
 * - em_correcao: correção ainda aberta;
 * - nao_corrigida: avaliação arquivada antes de a correção ser revisada (não muda mais).
 */
export type StudentHistoryOutcome = 'corrigida' | 'ausente' | 'em_correcao' | 'nao_corrigida'

export type StudentHistoryEntry = {
  correctionId: number
  examId: number
  examKind: HistoryExamKind
  subject: string
  segment: Segment
  gradeYear: number
  academicYear: number
  bimester: number | null
  date: string | null
  archived: boolean
  outcome: StudentHistoryOutcome
  /** Nota de 0 a 10 (mesmo cálculo da correção); só em `corrigida`. */
  grade: number | null
  /** Nota oficial gravada na pontuação: TRI ou percentual. */
  officialScore: OfficialScore | null
}

export type StudentHistoryYear = {
  academicYear: number
  assessments: number
  byKind: Record<HistoryExamKind, number>
  absences: number
  /** Média só das provas corrigidas, como no Desempenho. Atividade e recuperação não entram. */
  provaAverage: number | null
  provaGraded: number
  entries: StudentHistoryEntry[]
}

export type StudentHistory = {
  studentName: string | null
  assessments: number
  years: StudentHistoryYear[]
}

export type StudentIdentity = { classroomStudentId?: string | null; studentName?: string | null }
type Viewer = { id: number; role: string }

/**
 * Coordenação e Direção veem tudo. Professor vê só o que é dele: prova
 * atribuída, atividade que criou e recuperação da disciplina que dá na turma.
 */
export function historyScope(viewer: Viewer): SQL | undefined {
  if (isStaffSuperuser(viewer.role)) return undefined
  return or(
    and(inArray(generatedExams.examKind, ['prova', 'atividade']), eq(generatedExams.assignedTo, viewer.id)),
    and(eq(generatedExams.examKind, 'atividade'), eq(generatedExams.createdBy, viewer.id)),
    and(eq(generatedExams.examKind, 'recuperacao'), or(eq(generatedExams.assignedTo, viewer.id), recoveryExamTaughtBy(viewer.id))),
  )
}

type HistoryRow = {
  correctionId: number
  examId: number
  examKind: ExamKind
  subject: string
  segment: Segment
  gradeYear: number
  academicYear: number
  bimester: number | null
  appliedAt: Date | null
  archivedAt: Date | null
  studentName: string
  status: 'pendente' | 'revisado'
  attendanceStatus: 'presente' | 'ausente'
  answers: unknown
  scoreResult: unknown
  createdAt: Date
  updatedAt: Date | null
}

function outcomeOf(row: HistoryRow): StudentHistoryOutcome {
  if (row.attendanceStatus === 'ausente') return 'ausente'
  if (row.status === 'revisado') return 'corrigida'
  return row.archivedAt ? 'nao_corrigida' : 'em_correcao'
}

// Mais de uma correção do mesmo aluno na mesma avaliação (roster importado
// duas vezes) é a mesma avaliação: fica a revisada, depois a mais recente.
function preferred(a: HistoryRow, b: HistoryRow) {
  const reviewed = (row: HistoryRow) => (row.status === 'revisado' && row.attendanceStatus === 'presente' ? 1 : 0)
  if (reviewed(a) !== reviewed(b)) return reviewed(a) > reviewed(b) ? a : b
  return (a.updatedAt ?? a.createdAt).getTime() >= (b.updatedAt ?? b.createdAt).getTime() ? a : b
}

const emptyByKind = (): Record<HistoryExamKind, number> => ({ prova: 0, atividade: 0, recuperacao: 0 })

export function buildStudentHistory(rows: HistoryRow[]): StudentHistory {
  const byExam = new Map<number, HistoryRow>()
  for (const row of rows) {
    if (!(HISTORY_EXAM_KINDS as readonly string[]).includes(row.examKind)) continue
    const previous = byExam.get(row.examId)
    byExam.set(row.examId, previous ? preferred(previous, row) : row)
  }

  const entries: StudentHistoryEntry[] = [...byExam.values()].map((row) => {
    const outcome = outcomeOf(row)
    const date = row.appliedAt ?? row.createdAt
    return {
      correctionId: row.correctionId,
      examId: row.examId,
      examKind: row.examKind as HistoryExamKind,
      subject: row.subject,
      segment: row.segment,
      gradeYear: row.gradeYear,
      academicYear: row.academicYear,
      bimester: row.bimester,
      date: date ? date.toISOString() : null,
      archived: Boolean(row.archivedAt),
      outcome,
      grade: outcome === 'corrigida' ? totalGrade(row.answers as CorrectionAnswer[]) : null,
      officialScore: outcome === 'corrigida' ? officialScoreOf(row.scoreResult) : null,
    }
  })
  entries.sort((a, b) => b.academicYear - a.academicYear || (b.date ?? '').localeCompare(a.date ?? '') || b.examId - a.examId)

  const years = new Map<number, StudentHistoryYear>()
  for (const entry of entries) {
    const year = years.get(entry.academicYear) ?? { academicYear: entry.academicYear, assessments: 0, byKind: emptyByKind(), absences: 0, provaAverage: null, provaGraded: 0, entries: [] }
    year.assessments += 1
    year.byKind[entry.examKind] += 1
    if (entry.outcome === 'ausente') year.absences += 1
    year.entries.push(entry)
    years.set(entry.academicYear, year)
  }
  for (const year of years.values()) {
    const grades = year.entries.filter((entry) => entry.examKind === 'prova' && entry.grade !== null).map((entry) => entry.grade as number)
    year.provaGraded = grades.length
    year.provaAverage = grades.length ? Math.round((grades.reduce((sum, grade) => sum + grade, 0) / grades.length) * 10) / 10 : null
  }

  // Nome mais recente: o aluno pode ter sido importado com grafias diferentes.
  const latest = [...byExam.values()].sort((a, b) => (b.updatedAt ?? b.createdAt).getTime() - (a.updatedAt ?? a.createdAt).getTime())[0]
  return { studentName: latest?.studentName ?? null, assessments: entries.length, years: [...years.values()] }
}

/**
 * Pelo ID do aluno no Classroom (o mesmo em todas as turmas e anos). Sem ID,
 * pelo nome exato, como o restante do relatório.
 */
export async function loadStudentHistory(viewer: Viewer, identity: StudentIdentity): Promise<StudentHistory> {
  const classroomStudentId = identity.classroomStudentId?.trim()
  const studentName = identity.studentName?.trim()
  if (!classroomStudentId && !studentName) return { studentName: null, assessments: 0, years: [] }
  const conditions: SQL[] = [
    inArray(generatedExams.examKind, [...HISTORY_EXAM_KINDS]),
    classroomStudentId ? eq(examCorrections.classroomStudentId, classroomStudentId) : eq(examCorrections.studentName, studentName!),
  ]
  const scope = historyScope(viewer)
  if (scope) conditions.push(scope)

  const rows = await db.select({
    correctionId: examCorrections.id,
    examId: generatedExams.id,
    examKind: generatedExams.examKind,
    subject: generatedExams.subject,
    segment: generatedExams.segment,
    gradeYear: generatedExams.gradeYear,
    academicYear: generatedExams.academicYear,
    bimester: generatedExams.bimester,
    appliedAt: generatedExams.appliedAt,
    archivedAt: generatedExams.archivedAt,
    studentName: examCorrections.studentName,
    status: examCorrections.status,
    attendanceStatus: examCorrections.attendanceStatus,
    answers: examCorrections.answers,
    scoreResult: examCorrections.scoreResult,
    createdAt: examCorrections.createdAt,
    updatedAt: examCorrections.updatedAt,
  })
    .from(examCorrections)
    .innerJoin(generatedExams, eq(examCorrections.examId, generatedExams.id))
    .where(and(...conditions))

  return buildStudentHistory(rows)
}
