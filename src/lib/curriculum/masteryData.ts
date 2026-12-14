// Carregamento de evidências BNCC a partir das correções revisadas, comum ao
// domínio individual (Bloco 4) e à trajetória do aluno/turma (Bloco 6).
// Mantém num lugar só o escopo de acesso: professor só vê provas atribuídas
// a ele; coordenação/direção veem tudo (ou filtram por professor).
//
// Desde 14/12/2026 a atividade impressa também é evidência de aprendizagem:
// teia, domínio e trajetória usam `LEARNING_EVIDENCE_KINDS`. Recuperação,
// painel e médias seguem só com provas (`RESULT_EVIDENCE_KINDS`, o padrão).

import { and, eq, inArray, isNull, or, type SQL } from 'drizzle-orm'
import { db } from '@/db/client'
import { curriculumPlans, curriculumPlanSkills, curriculumPlanUnits, curriculumPlanVersions, examCorrections, generatedExams } from '@/db/schema'
import { isStaffSuperuser, type UserRole } from '@/lib/auth/roles'
import { questionMaxGrade } from '@/lib/corrections/gradeNormalization'
import type { ExamGenerationResult } from '@/lib/gemini/examSchema'
import { currentBimester } from '@/lib/exams/currentBimester'
import type { CorrectionAnswer } from '@/types/correction'
import type { Segment } from '@/types/exam'
import type { MasteryEvidenceItem, MasteryScope, PlannedMasterySkill } from './studentMastery'

export type EvidenceWithContext = MasteryEvidenceItem & {
  /** Identificador estável do aluno: id do Classroom quando existe, senão o nome. */
  studentKey: string
  /** Prova ou atividade impressa: a teia mostra quantas questões vieram de cada uma. */
  source: 'prova' | 'atividade'
  /** Data de referência da avaliação (aplicação > correção > criação), ISO. */
  assessedAt: string
}

export function canonicalSubject(subject: string) {
  const normalized = subject.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLocaleLowerCase('pt-BR')
  return normalized === 'lingua portuguesa' ? 'portugues' : normalized
}

export function scopeKey(scope: MasteryScope) {
  return `${scope.academicYear}:${scope.segment}:${scope.gradeYear}:${canonicalSubject(scope.subject)}:${scope.bimester}`
}

type Viewer = { id: number; role: UserRole | string }

/** Resultados oficiais (recuperação, painel, médias): só provas. */
export const RESULT_EVIDENCE_KINDS = ['prova'] as const
/** Aprendizagem (teia, domínio, trajetória): provas e atividades impressas. */
export const LEARNING_EVIDENCE_KINDS = ['prova', 'atividade'] as const
export type EvidenceKind = (typeof LEARNING_EVIDENCE_KINDS)[number]

/** Filtros aceitos via query string; `studentId`/`student` restringem a um aluno. */
export function evidenceConditions(viewer: Viewer, params: URLSearchParams, kinds: readonly EvidenceKind[] = RESULT_EVIDENCE_KINDS): SQL[] {
  const conditions: SQL[] = [
    eq(examCorrections.status, 'revisado'),
    eq(examCorrections.attendanceStatus, 'presente'),
    kinds.length === 1 ? eq(generatedExams.examKind, kinds[0]) : inArray(generatedExams.examKind, [...kinds]),
  ]
  if (!isStaffSuperuser(viewer.role as UserRole)) conditions.push(eq(generatedExams.assignedTo, viewer.id))
  else if (params.get('assignedTo')) conditions.push(eq(generatedExams.assignedTo, Number(params.get('assignedTo'))))

  const subject = params.get('subject')
  const gradeYear = params.get('gradeYear')
  const segment = params.get('segment')
  const academicYear = params.get('academicYear')
  const bimester = params.get('bimester')
  const classroomCourseId = params.get('classroomCourseId')
  const examId = params.get('examId')
  const classroomStudentId = params.get('studentId')?.trim()
  const studentName = params.get('student')?.trim()
  if (subject) conditions.push(eq(generatedExams.subject, subject))
  if (gradeYear) conditions.push(eq(generatedExams.gradeYear, Number(gradeYear)))
  if (segment) conditions.push(eq(generatedExams.segment, segment as Segment))
  if (academicYear) conditions.push(eq(generatedExams.academicYear, Number(academicYear)))
  // Atividade sem bimestre ganha o da habilidade no Planejamento (loadEvidence
  // refaz o recorte por bimestre depois de resolver cada habilidade).
  if (bimester) conditions.push(kinds.includes('atividade')
    ? or(eq(generatedExams.bimester, Number(bimester)), and(eq(generatedExams.examKind, 'atividade'), isNull(generatedExams.bimester)))!
    : eq(generatedExams.bimester, Number(bimester)))
  if (classroomCourseId) conditions.push(eq(generatedExams.classroomCourseId, classroomCourseId))
  if (examId) conditions.push(eq(generatedExams.id, Number(examId)))
  if (classroomStudentId) conditions.push(eq(examCorrections.classroomStudentId, classroomStudentId))
  else if (studentName) conditions.push(eq(examCorrections.studentName, studentName))
  return conditions
}

type EvidenceQuestion = Pick<ExamGenerationResult['questions'][number], 'number' | 'bnccStatus' | 'bnccCodes' | 'bnccSummary' | 'weight'>
const EVIDENCE_PAYLOAD_BATCH = 100

/**
 * Cada prova é lida uma vez (não uma vez por correção) e só com os campos da
 * evidência. Antes o payload completo vinha repetido em cada correção: ~900 MB
 * de heap para o ano de 2026, o que derrubava o web (14/12/2026).
 */
async function loadEvidenceQuestions(examIds: number[]) {
  const byExam = new Map<number, Map<number, EvidenceQuestion>>()
  for (let start = 0; start < examIds.length; start += EVIDENCE_PAYLOAD_BATCH) {
    const rows = await db.select({ id: generatedExams.id, generationPayload: generatedExams.generationPayload })
      .from(generatedExams)
      .where(inArray(generatedExams.id, examIds.slice(start, start + EVIDENCE_PAYLOAD_BATCH)))
    for (const row of rows) {
      const payload = row.generationPayload as ExamGenerationResult | null
      byExam.set(row.id, new Map((payload?.questions ?? []).map(({ number, bnccStatus, bnccCodes, bnccSummary, weight }) => [number, { number, bnccStatus, bnccCodes, bnccSummary, weight }])))
    }
  }
  return byExam
}

type PlanContext = Omit<MasteryScope, 'bimester'>
function planContextKey(context: PlanContext) {
  return `${context.academicYear}:${context.segment}:${context.gradeYear}:${canonicalSubject(context.subject)}`
}

/**
 * Bimestre de uma habilidade trabalhada em atividade sem bimestre. Vale o
 * bimestre em que ela está no Planejamento; se ela aparece em mais de um, o
 * da data de aplicação, senão o planejado mais recente antes dela (retomada),
 * senão o primeiro planejado (antecipação). Fora do Planejamento, vale a data.
 */
export function activitySkillBimester(plannedBimesters: readonly number[] | undefined, assessedAt: Date): number {
  const fromDate = currentBimester(assessedAt)
  if (!plannedBimesters?.length || plannedBimesters.includes(fromDate)) return fromDate
  const earlier = plannedBimesters.filter((bimester) => bimester < fromDate)
  return earlier.length ? Math.max(...earlier) : Math.min(...plannedBimesters)
}

/** Bimestres planejados de cada habilidade, por ano/segmento/série/disciplina. */
async function loadPlannedBimesters(contexts: PlanContext[]) {
  const byCode = new Map<string, number[]>()
  if (!contexts.length) return byCode
  const keys = new Set(contexts.map(planContextKey))
  const planned = await loadPlannedSkills([...new Set(contexts.map((context) => context.academicYear))], (plan) => (keys.has(planContextKey(plan)) ? plan : null))
  for (const skill of planned) {
    const key = `${planContextKey(skill)}:${skill.code.trim().toUpperCase()}`
    const bimesters = byCode.get(key) ?? []
    if (!bimesters.includes(skill.bimester)) bimesters.push(skill.bimester)
    byCode.set(key, bimesters)
  }
  return byCode
}

/** `bimester`: recorte pedido na tela, refeito depois de resolver o bimestre das atividades. */
export async function loadEvidence(conditions: SQL[], options: { bimester?: number | null } = {}): Promise<{ evidence: EvidenceWithContext[]; scopes: Map<string, MasteryScope> }> {
  const corrections = await db.select({
    examId: generatedExams.id,
    examKind: generatedExams.examKind,
    academicYear: generatedExams.academicYear,
    segment: generatedExams.segment,
    gradeYear: generatedExams.gradeYear,
    subject: generatedExams.subject,
    bimester: generatedExams.bimester,
    appliedAt: generatedExams.appliedAt,
    correctedAt: generatedExams.correctedAt,
    createdAt: generatedExams.createdAt,
    answers: examCorrections.answers,
    classroomStudentId: examCorrections.classroomStudentId,
    studentName: examCorrections.studentName,
  }).from(examCorrections).innerJoin(generatedExams, eq(examCorrections.examId, generatedExams.id)).where(and(...conditions))

  const questionsByExam = await loadEvidenceQuestions([...new Set(corrections.map((correction) => correction.examId))])
  const activityWithoutBimester = (correction: (typeof corrections)[number]) => !correction.bimester && correction.examKind === 'atividade'
  const plannedBimesters = await loadPlannedBimesters(corrections.filter(activityWithoutBimester))
  const evidence: EvidenceWithContext[] = []
  const scopes = new Map<string, MasteryScope>()
  for (const correction of corrections) {
    // Prova sem bimestre segue fora: não há como situá-la no ano.
    if (!correction.bimester && !activityWithoutBimester(correction)) continue
    const context = { academicYear: correction.academicYear, segment: correction.segment, gradeYear: correction.gradeYear, subject: correction.subject }
    const studentKey = correction.classroomStudentId ? `classroom:${correction.classroomStudentId}` : `nome:${correction.studentName}`
    const assessedDate = correction.appliedAt ?? correction.correctedAt ?? correction.createdAt
    const assessedAt = assessedDate.toISOString()
    const source: EvidenceKind = correction.examKind === 'atividade' ? 'atividade' : 'prova'
    // Avaliação com bimestre marca o recorte mesmo sem questão mapeada (como antes).
    if (correction.bimester && (!options.bimester || correction.bimester === options.bimester)) scopes.set(scopeKey({ ...context, bimester: correction.bimester }), { ...context, bimester: correction.bimester })
    const questions = questionsByExam.get(correction.examId) ?? new Map<number, EvidenceQuestion>()
    const answers = Array.isArray(correction.answers) ? correction.answers as CorrectionAnswer[] : []
    for (const answer of answers) {
      const question = questions.get(answer.questionNumber)
      if (!question || question.bnccStatus !== 'mapeado') continue
      // Resposta ainda sem correção não é evidência (nem acerto nem erro).
      const graded = answer.type === 'objetiva' ? answer.isCorrect !== null : answer.finalGrade !== null
      if (!graded) continue
      const possiblePoints = questionMaxGrade({ weight: answer.weight ?? question.weight })
      const earnedPoints = answer.type === 'objetiva' ? (answer.isCorrect ? possiblePoints : 0) : Math.min(Math.max(answer.finalGrade ?? 0, 0), possiblePoints)
      const codes = [...new Set((question.bnccCodes ?? []).map((code) => code.trim().toUpperCase()).filter(Boolean))]
      for (const code of codes) {
        const bimester = correction.bimester ?? activitySkillBimester(plannedBimesters.get(`${planContextKey(context)}:${code}`), assessedDate)
        if (options.bimester && bimester !== options.bimester) continue
        const scope = { ...context, bimester }
        scopes.set(scopeKey(scope), scope)
        evidence.push({ ...scope, code, description: question.bnccSummary ?? null, examId: correction.examId, questionNumber: answer.questionNumber, earnedPoints, possiblePoints, studentKey, assessedAt, source })
      }
    }
  }
  return { evidence, scopes }
}

/**
 * Habilidades da versão mais recente de cada planejamento. `match` decide que
 * planos entram: por padrão, só os recortes (ano/segmento/série/disciplina/
 * bimestre) em que houve avaliação; a trajetória usa todos os bimestres das
 * disciplinas avaliadas no ano, para medir cobertura acumulada.
 */
export async function loadPlannedSkills(years: number[], match: (plan: MasteryScope) => MasteryScope | null): Promise<PlannedMasterySkill[]> {
  if (!years.length) return []
  const planRows = await db.select({
    planId: curriculumPlans.id,
    academicYear: curriculumPlans.academicYear,
    segment: curriculumPlans.segment,
    gradeYear: curriculumPlans.gradeYear,
    subject: curriculumPlans.subject,
    bimester: curriculumPlans.bimester,
    versionNumber: curriculumPlanVersions.versionNumber,
    status: curriculumPlanVersions.status,
    code: curriculumPlanSkills.code,
    description: curriculumPlanSkills.description,
    targetMasteryPercent: curriculumPlanSkills.targetMasteryPercent,
  }).from(curriculumPlans)
    .innerJoin(curriculumPlanVersions, eq(curriculumPlanVersions.planId, curriculumPlans.id))
    .innerJoin(curriculumPlanUnits, eq(curriculumPlanUnits.versionId, curriculumPlanVersions.id))
    .innerJoin(curriculumPlanSkills, eq(curriculumPlanSkills.unitId, curriculumPlanUnits.id))
    .where(inArray(curriculumPlans.academicYear, years))

  // Versão oficial (aprovada/encerrada mais recente) de cada planejamento; sem
  // nenhuma aprovada (ex.: fotografias de 2026 importadas), vale a mais recente.
  const latestVersion = new Map<number, number>()
  const officialNumber = new Map<number, number>()
  for (const row of planRows) {
    latestVersion.set(row.planId, Math.max(latestVersion.get(row.planId) ?? 0, row.versionNumber))
    if (row.status === 'aprovado' || row.status === 'encerrado') officialNumber.set(row.planId, Math.max(officialNumber.get(row.planId) ?? 0, row.versionNumber))
  }
  for (const [planId, versionNumber] of officialNumber) latestVersion.set(planId, versionNumber)
  const unique = new Set<string>()
  const planned: PlannedMasterySkill[] = []
  for (const row of planRows) {
    if (row.versionNumber !== latestVersion.get(row.planId)) continue
    const scope = match(row)
    if (!scope) continue
    const skillKey = `${row.planId}:${row.code.trim().toUpperCase()}`
    if (unique.has(skillKey)) continue
    unique.add(skillKey)
    planned.push({ ...scope, code: row.code, description: row.description, targetMasteryPercent: row.targetMasteryPercent })
  }
  return planned
}
