import { randomUUID } from 'node:crypto'
import { isTransientGoogleError } from '@/lib/docs/googleWrite'
import { isPublishedRecoveryExam, publishedRecoveryExam, recoveryReviewRevision } from './publication'
// Serviço da prova de recuperação individualizada (18/11/2026). Regras puras
// em ./recoveryPlan.ts; fluxo completo em docs/PROVA_RECUPERACAO.md.
//
// Fluxo (o mesmo da tela Gerar prova, por aluno): lote (turma + disciplina +
// período) com a Composição (origem, total, proporção de alternativas) →
// professor marca alunos → cada um ganha a Matriz por capítulo montada das
// habilidades abaixo de 60% (status 'planejado') → Conferência: o professor
// ajusta a matriz de cada aluno → "Gerar provas" enfileira um job
// 'gerar_prova' por aluno, a partir do Planejamento aprovado do período, com
// as questões de cada capítulo restritas às habilidades fracas → o worker
// grava a prova como 'recuperacao' e a liga ao aluno → professor revisa e
// envia o lote → coordenação/direção aprova (gera os Docs) → fila de
// impressão por sala.

import { and, asc, desc, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm'
import { db } from '@/db/client'
import { curriculumPlans, curriculumPlanVersions, examCorrections, generatedExams, generationJobs, recoveryRounds, recoveryStudents, users, type RecoveryContentPlanItem, type RecoveryRoundStatus, type RecoverySkill } from '@/db/schema'
import { isStaffSuperuser } from '@/lib/auth/roles'
import { calculateStudentMastery } from '@/lib/curriculum/studentMastery'
import { canonicalSubject, evidenceConditions, loadEvidence, RESULT_EVIDENCE_KINDS } from '@/lib/curriculum/masteryData'
import { questionMaxGrade } from '@/lib/corrections/gradeNormalization'
import type { CorrectionAnswer } from '@/types/correction'
import { PLAN_VERSION_STATUS_FOR_GENERATION } from '@/lib/curriculum/planCurriculum'
import { getCurriculumForExam } from '@/lib/sheets/curriculumService'
import { gerarProvaJobPayloadSchema } from '@/lib/queue/types'
import { consultarSituacoesAee } from './harmohubAee'
import { adaptedRecoveryPayload, pendingRecoveryProposals } from './aeeState'
import { sourceFingerprint } from './aeeService'
import { generateExamDocs } from '@/lib/docs/generateExamDocs'
import type { ExamGenerationResult } from '@/lib/gemini/examSchema'
import { buildRecoveryContentPlan, evidenceForPeriod, focusCodesFor, missedExamSkill, periodBimesters, selectWeakChapters, type ChapterEvidence, periodLabel, RECOVERY_RULES, selectRecoverySkills, validateRecoveryContentPlan, type RecoveryUnit } from './recoveryPlan'

export class RecoveryError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

export type Viewer = { id: number; role: string }
export type RosterStudent = { classroomStudentId: string; name: string; email: string | null }
type Round = typeof recoveryRounds.$inferSelect
export type RecoveryComposition = { questionSource: 'acervo' | 'ia'; objectivePercentage: number; questionCount: number }

// ---------------------------------------------------------------------------
// Lote
// ---------------------------------------------------------------------------

/** Disciplinas da turma e o recorte (segmento/série/ano letivo) de cada uma, a partir das provas vinculadas. */
export async function courseSubjects(classroomCourseId: string, viewer: Viewer) {
  const exams = await db.select({ subject: generatedExams.subject, segment: generatedExams.segment, gradeYear: generatedExams.gradeYear, academicYear: generatedExams.academicYear, createdAt: generatedExams.createdAt })
    .from(generatedExams)
    .where(and(
      eq(generatedExams.examKind, 'prova'),
      eq(generatedExams.classroomCourseId, classroomCourseId),
      ...(!isStaffSuperuser(viewer.role) ? [eq(generatedExams.assignedTo, viewer.id)] : []),
    ))
    .orderBy(desc(generatedExams.createdAt))
  const bySubject = new Map<string, { subject: string; segment: Round['segment']; gradeYear: number; academicYear: number }>()
  for (const exam of exams) if (!bySubject.has(exam.subject)) bySubject.set(exam.subject, { subject: exam.subject, segment: exam.segment, gradeYear: exam.gradeYear, academicYear: exam.academicYear })
  return [...bySubject.values()].sort((a, b) => a.subject.localeCompare(b.subject, 'pt-BR'))
}

function clampComposition(input: Partial<RecoveryComposition>): RecoveryComposition {
  return {
    questionSource: input.questionSource ?? 'acervo',
    objectivePercentage: Math.min(100, Math.max(0, Math.round(input.objectivePercentage ?? RECOVERY_RULES.defaultObjectivePercentage))),
    questionCount: Math.min(RECOVERY_RULES.maxQuestions, Math.max(RECOVERY_RULES.minQuestions, input.questionCount ?? RECOVERY_RULES.defaultQuestions)),
  }
}

export async function openRound(input: { classroomCourseId: string; classLabel: string; subject: string; bimester: number | null; semester?: number | null } & Partial<RecoveryComposition>, viewer: Viewer): Promise<Round> {
  const semester = input.bimester ? null : (input.semester ?? null)
  const scope = (await courseSubjects(input.classroomCourseId, viewer)).find((item) => item.subject === input.subject)
  if (!scope) throw new RecoveryError('Esta turma não tem prova da disciplina vinculada a você. A recuperação usa as correções dessas provas para achar as habilidades fracas.', 422)
  const existing = await db.query.recoveryRounds.findFirst({ where: (table, { and, eq, isNull }) => and(
    eq(table.classroomCourseId, input.classroomCourseId), eq(table.academicYear, scope.academicYear), eq(table.subject, input.subject),
    input.bimester === null ? isNull(table.bimester) : eq(table.bimester, input.bimester),
    semester === null ? isNull(table.semester) : eq(table.semester, semester),
  ) })
  if (existing) {
    assertRoundAccess(existing, viewer)
    if (existing.archivedAt) throw new RecoveryError('O lote deste período está arquivado.', 409)
    return existing
  }
  const [created] = await db.insert(recoveryRounds).values({
    classroomCourseId: input.classroomCourseId,
    classLabel: input.classLabel.trim().slice(0, 160) || input.classroomCourseId,
    academicYear: scope.academicYear,
    segment: scope.segment,
    gradeYear: scope.gradeYear,
    subject: input.subject,
    bimester: input.bimester,
    semester,
    ...clampComposition(input),
    createdBy: viewer.id,
  }).returning()
  return created!
}

export function assertRoundAccess(round: Round, viewer: Viewer) {
  if (!isStaffSuperuser(viewer.role) && round.createdBy !== viewer.id) throw new RecoveryError('Você não tem permissão para acessar este lote de recuperação.', 403)
}

export async function getRound(roundId: number, viewer: Viewer): Promise<Round> {
  const round = await db.query.recoveryRounds.findFirst({ where: eq(recoveryRounds.id, roundId) })
  if (!round || round.archivedAt) throw new RecoveryError('Lote de recuperação não encontrado.', 404)
  assertRoundAccess(round, viewer)
  return round
}

function assertEditable(round: Round) {
  if (round.status !== 'aberto') throw new RecoveryError('O lote já foi enviado para aprovação. Peça à coordenação para devolvê-lo antes de mudar os alunos.', 409)
}

export async function openRoundForAddition(round: Round, viewer: Viewer) {
  assertRoundAccess(round, viewer)
  if (round.status === 'aberto') return
  if (round.approvalJob?.state === 'pendente') throw new RecoveryError('Aguarde a conclusão da geração dos documentos antes de reabrir o lote.', 409)
  const [opened] = await db.update(recoveryRounds).set({ status: 'aberto', approvalJob: null, updatedAt: new Date() })
    .where(and(eq(recoveryRounds.id, round.id), eq(recoveryRounds.status, round.status),
      sql`${recoveryRounds.approvalJob}->>'state' IS DISTINCT FROM 'pendente'`))
    .returning({ id: recoveryRounds.id })
  if (!opened) throw new RecoveryError('A etapa do lote mudou. Atualize a página antes de abrir a inclusão.', 409)
}

export async function closeRoundAddition(round: Round, viewer: Viewer) {
  assertRoundAccess(round, viewer)
  await db.transaction(async tx => {
    const [current] = await tx.select().from(recoveryRounds).where(eq(recoveryRounds.id, round.id)).for('update')
    if (current?.status !== 'aberto' || (!current.approvedAt && !current.printedAt)) {
      throw new RecoveryError('O lote precisa estar com uma inclusão aberta após a aprovação.', 409)
    }

    const students = await tx.select().from(recoveryStudents).where(eq(recoveryStudents.roundId, current.id)).for('update')
    const active = students.filter(student => student.status !== 'removido' && student.status !== 'sem_habilidades')
    const exams = await tx.select().from(generatedExams).where(inArray(generatedExams.id, active.flatMap(student => student.examId ? [student.examId] : [])))
    const byId = new Map(exams.map(exam => [exam.id, exam]))
    if (!active.length || active.some(student => {
      const exam = byId.get(student.examId ?? 0)
      return student.status !== 'gerada' || !exam || !isPublishedRecoveryExam(exam, current)
    })) {
      throw new RecoveryError('Há alunos sem prova publicada. Conclua a inclusão ou remova as pendências antes de encerrá-la.', 409)
    }

    await tx.update(recoveryRounds).set({ status: current.printedAt ? 'impresso' : 'aprovado', updatedAt: new Date() })
      .where(eq(recoveryRounds.id, current.id))
  })
}

export async function listRounds(viewer: Viewer, filters: { classroomCourseId?: string; statuses?: RecoveryRoundStatus[]; includeAee?: boolean } = {}) {
  const rounds = await db.select().from(recoveryRounds).where(and(
    isNull(recoveryRounds.archivedAt),
    ...(filters.classroomCourseId ? [eq(recoveryRounds.classroomCourseId, filters.classroomCourseId)] : []),
    ...(filters.statuses?.length ? [inArray(recoveryRounds.status, filters.statuses)] : []),
    ...(!isStaffSuperuser(viewer.role) ? [eq(recoveryRounds.createdBy, viewer.id)] : []),
  )).orderBy(asc(recoveryRounds.classLabel), asc(recoveryRounds.subject), desc(recoveryRounds.createdAt))
  if (!rounds.length) return []
  const students = await db.select({
    roundId: recoveryStudents.roundId, status: recoveryStudents.status, examId: recoveryStudents.examId,
    classroomStudentId: recoveryStudents.classroomStudentId, name: recoveryStudents.studentName,
    hasAdaptation: isNotNull(recoveryStudents.aeeAdaptation).as('has_adaptation'),
  }).from(recoveryStudents).where(inArray(recoveryStudents.roundId, rounds.map(round => round.id)))
  const generated = students.filter(student => student.status === 'gerada' && student.examId)
  const identities = [...new Map(generated.filter(student => !student.hasAdaptation)
    .map(student => [student.classroomStudentId, student])).values()]
  const [aee, owners] = filters.includeAee ? await Promise.all([
    consultarSituacoesAee(identities),
    db.select({ id: users.id, name: users.name }).from(users)
      .where(inArray(users.id, [...new Set(rounds.map(round => round.createdBy))])),
  ]) : [null, []]
  const names = new Map(owners.map(owner => [owner.id, owner.name]))
  return rounds.map((round) => {
    const mine = students.filter(student => student.roundId === round.id && student.status !== 'removido')
    const ready = generated.filter(student => student.roundId === round.id)
    return { ...round, studentCount: mine.length, readyCount: ready.length,
      generatingCount: mine.filter(student => student.status === 'gerando').length,
      aeeGeneratedCount: aee ? ready.filter(student => student.hasAdaptation || aee.get(student.classroomStudentId) === 'aee').length : undefined,
      ownerName: names.get(round.createdBy),
    }
  })
}

// ---------------------------------------------------------------------------
// Planejamento do período (capítulos)
// ---------------------------------------------------------------------------

export type RecoveryChapter = RecoveryUnit & { title: string; content: string | null; bimester: number | null }

/**
 * Capítulos do Planejamento aprovado do período (um planejamento por
 * bimestre; semestre e ano juntam vários). É a mesma seleção que a geração
 * usa, então o rowIndex da matriz é o mesmo nos dois lados.
 */
export async function roundCurriculum(round: Round) {
  const bimesters = periodBimesters(round)
  const plans = await db.select({ id: curriculumPlans.id, bimester: curriculumPlans.bimester })
    .from(curriculumPlans)
    .innerJoin(curriculumPlanVersions, eq(curriculumPlanVersions.planId, curriculumPlans.id))
    .where(and(
      eq(curriculumPlans.academicYear, round.academicYear), eq(curriculumPlans.segment, round.segment),
      eq(curriculumPlans.gradeYear, round.gradeYear), eq(curriculumPlans.subject, round.subject),
      eq(curriculumPlanVersions.status, PLAN_VERSION_STATUS_FOR_GENERATION),
      ...(bimesters ? [inArray(curriculumPlans.bimester, bimesters)] : []),
    ))
  const planIds = [...new Set(plans.sort((a, b) => a.bimester - b.bimester || a.id - b.id).map((plan) => plan.id))]
  if (!planIds.length) throw new RecoveryError(`Não há planejamento aprovado de ${round.subject} (${round.gradeYear}º ano) em ${periodLabel(round.bimester, round.semester).toLowerCase()}. A recuperação gera a partir do Planejamento, como a prova bimestral.`, 422)
  const selection = await getCurriculumForExam({
    segment: round.segment, gradeYear: round.gradeYear, subject: round.subject, academicYear: round.academicYear,
    ...(planIds.length === 1 ? { curriculumPlanId: planIds[0], ...(round.bimester ? { bimester: round.bimester } : {}) } : { curriculumPlanIds: planIds }),
  })
  const chapters: RecoveryChapter[] = selection.units.map((unit) => ({
    rowIndex: unit.rowIndex,
    title: unit.tituloCapitulo || 'Capítulo sem título',
    content: unit.conteudo || null,
    bimester: unit.bimestre ? Number(unit.bimestre) || null : null,
    codes: unit.habilidades.status === 'mapeado' ? unit.habilidades.skills.map((skill) => skill.code.toUpperCase()) : [],
  }))
  return { planIds, chapters }
}

// ---------------------------------------------------------------------------
// Diagnóstico: habilidades fracas por aluno
// ---------------------------------------------------------------------------

/**
 * Bimestres do período em que o aluno faltou à prova da disciplina e não tem
 * nenhuma outra correção revisada com presença. Mesmo escopo de acesso das
 * evidências: professor só enxerga as provas atribuídas a ele.
 */
async function missedBimestersByStudent(round: Round, viewer: Viewer, presentBimesters: Map<string, Set<number>>) {
  const bimesters = periodBimesters(round)
  const rows = await db.select({ classroomStudentId: examCorrections.classroomStudentId, subject: generatedExams.subject, bimester: generatedExams.bimester })
    .from(examCorrections)
    .innerJoin(generatedExams, eq(examCorrections.examId, generatedExams.id))
    .where(and(
      eq(examCorrections.attendanceStatus, 'ausente'),
      isNotNull(examCorrections.classroomStudentId),
      // Prova regular arquivada continua valendo: arquivar só tira a prova da
      // lista ativa, nunca o resultado (nem a falta) do aluno.
      eq(generatedExams.examKind, 'prova'),
      eq(generatedExams.academicYear, round.academicYear),
      eq(generatedExams.segment, round.segment),
      eq(generatedExams.gradeYear, round.gradeYear),
      isNotNull(generatedExams.bimester),
      ...(bimesters ? [inArray(generatedExams.bimester, bimesters)] : []),
      ...(!isStaffSuperuser(viewer.role) ? [eq(generatedExams.assignedTo, viewer.id)] : []),
    ))
  const subject = canonicalSubject(round.subject)
  const missed = new Map<string, Set<number>>()
  for (const row of rows) {
    if (canonicalSubject(row.subject) !== subject || !row.classroomStudentId || row.bimester == null) continue
    if (presentBimesters.get(row.classroomStudentId)?.has(row.bimester)) continue
    missed.set(row.classroomStudentId, (missed.get(row.classroomStudentId) ?? new Set()).add(row.bimester))
  }
  return missed
}

/**
 * Evidência por capítulo (recoveryPlan.ts, regra 5): questões revisadas do
 * período cujo código BNCC não está planejado em nenhum capítulo do período
 * (ou que não têm código, como Inglês dos anos iniciais) contam para o
 * capítulo de onde saíram.
 */
async function chapterEvidenceByStudent(round: Round, viewer: Viewer, plannedCodes: Set<string>) {
  const params = new URLSearchParams({ subject: round.subject, gradeYear: String(round.gradeYear), academicYear: String(round.academicYear), segment: round.segment })
  const bimesters = periodBimesters(round)
  // O conteúdo da prova não vem junto de cada correção (uma turma repetiria o
  // mesmo JSON dezenas de vezes): é carregado uma vez por prova, depois.
  const rows = await db.select({
    examId: generatedExams.id,
    subject: generatedExams.subject,
    bimester: generatedExams.bimester,
    answers: examCorrections.answers,
    classroomStudentId: examCorrections.classroomStudentId,
  }).from(examCorrections).innerJoin(generatedExams, eq(examCorrections.examId, generatedExams.id)).where(and(...evidenceConditions(viewer, params, RESULT_EVIDENCE_KINDS)))
  const subject = canonicalSubject(round.subject)
  const relevant = rows.filter((row): row is typeof row & { classroomStudentId: string; bimester: number } =>
    Boolean(row.classroomStudentId) && row.bimester != null && canonicalSubject(row.subject) === subject
    && (!bimesters || bimesters.includes(row.bimester)))
  const examIds = [...new Set(relevant.map((row) => row.examId))]
  const payloads = examIds.length
    ? await db.select({ id: generatedExams.id, generationPayload: generatedExams.generationPayload }).from(generatedExams).where(inArray(generatedExams.id, examIds))
    : []
  const questionsByExam = new Map(payloads.map((exam) => [
    exam.id,
    new Map(((exam.generationPayload as ExamGenerationResult).questions ?? []).map((question) => [question.number, question])),
  ]))
  const byStudent = new Map<string, ChapterEvidence[]>()
  for (const row of relevant) {
    const questions = questionsByExam.get(row.examId) ?? new Map<number, ExamGenerationResult['questions'][number]>()
    const answers = Array.isArray(row.answers) ? row.answers as CorrectionAnswer[] : []
    for (const answer of answers) {
      const question = questions.get(answer.questionNumber)
      const title = question?.curriculumSnapshot?.unitTitle?.trim()
      if (!question || !title) continue
      if ((question.bnccCodes ?? []).some((code) => plannedCodes.has(code.trim().toUpperCase()))) continue
      const graded = answer.type === 'objetiva' ? answer.isCorrect !== null : answer.finalGrade !== null
      if (!graded) continue
      const possiblePoints = questionMaxGrade({ weight: answer.weight ?? question.weight })
      const earnedPoints = answer.type === 'objetiva' ? (answer.isCorrect ? possiblePoints : 0) : Math.min(Math.max(answer.finalGrade ?? 0, 0), possiblePoints)
      const list = byStudent.get(row.classroomStudentId) ?? []
      list.push({ title, bimester: row.bimester, earnedPoints, possiblePoints, questions: 1 })
      byStudent.set(row.classroomStudentId, list)
    }
  }
  return byStudent
}

/**
 * Habilidades fracas e insuficientes de cada aluno, lidas das correções
 * revisadas que o usuário pode ver. Quem faltou à prova de um bimestre do
 * período ganha o marcador `missedBimester` (recoveryPlan.ts, regra 4) e
 * questão sem BNCC planejada vira diagnóstico por capítulo (regra 5).
 * `chapters` evita reler o planejamento quando quem chama já leu; sem
 * planejamento aprovado, fica só a leitura por BNCC (como antes).
 */
export async function diagnoseStudents(round: Round, viewer: Viewer, chapters?: RecoveryChapter[]) {
  const units = chapters ?? await roundCurriculum(round).then((curriculum) => curriculum.chapters).catch(() => [] as RecoveryChapter[])
  const plannedCodes = new Set(units.flatMap((unit) => unit.codes.map((code) => code.toUpperCase())))
  const params = new URLSearchParams({ subject: round.subject, gradeYear: String(round.gradeYear), academicYear: String(round.academicYear), segment: round.segment })
  // Quem vai para a recuperação sai só das provas; atividade não entra (14/12/2026).
  const { evidence } = await loadEvidence(evidenceConditions(viewer, params, RESULT_EVIDENCE_KINDS))
  const subject = canonicalSubject(round.subject)
  const ofSubject = evidence.filter((item) => canonicalSubject(item.subject) === subject && item.studentKey.startsWith('classroom:'))
  const presentBimesters = new Map<string, Set<number>>()
  for (const item of ofSubject) {
    const id = item.studentKey.slice('classroom:'.length)
    presentBimesters.set(id, (presentBimesters.get(id) ?? new Set()).add(item.bimester))
  }
  // Com planejamento lido, código fora do planejamento vai para o diagnóstico por capítulo.
  const bnccEvidence = units.length ? ofSubject.filter((item) => plannedCodes.has(item.code.toUpperCase())) : ofSubject
  const byStudent = new Map<string, typeof ofSubject>()
  for (const item of evidenceForPeriod(bnccEvidence, round)) {
    const id = item.studentKey.slice('classroom:'.length)
    byStudent.set(id, [...(byStudent.get(id) ?? []), item])
  }
  const result = new Map<string, { weak: RecoverySkill[]; insufficient: RecoverySkill[] }>()
  const entry = (studentId: string) => result.get(studentId) ?? { weak: [], insufficient: [] }
  for (const [studentId, items] of byStudent) result.set(studentId, selectRecoverySkills(calculateStudentMastery([], items)))
  if (units.length) {
    for (const [studentId, items] of await chapterEvidenceByStudent(round, viewer, plannedCodes)) {
      const weakChapters = selectWeakChapters(units, items)
      if (!weakChapters.length) continue
      const current = entry(studentId)
      // Capítulo de amostra pequena só entra se o aluno não tem outra leitura fraca, como na BNCC.
      const solid = weakChapters.filter((chapter) => !chapter.smallSample)
      const hasOther = current.weak.some((skill) => !skill.smallSample)
      result.set(studentId, { ...current, weak: [...current.weak, ...(solid.length || hasOther ? solid : weakChapters)] })
    }
  }
  for (const [studentId, bimesters] of await missedBimestersByStudent(round, viewer, presentBimesters)) {
    const current = entry(studentId)
    result.set(studentId, { ...current, weak: [...current.weak, ...[...bimesters].sort((a, b) => a - b).map(missedExamSkill)] })
  }
  return result
}

// ---------------------------------------------------------------------------
// Marcação, matriz, geração e remoção
// ---------------------------------------------------------------------------

async function studentExamJobPayload(round: Round, recoveryStudentId: number, contentPlan: RecoveryContentPlanItem[], focusCodes: string[]) {
  const { planIds, chapters } = await roundCurriculum(round)
  const problem = validateRecoveryContentPlan(contentPlan, chapters.map((chapter) => chapter.rowIndex), round.questionCount)
  if (problem) throw new RecoveryError(`${problem} Ajuste a matriz do aluno na Conferência (o planejamento pode ter mudado).`, 409)
  const parsed = gerarProvaJobPayloadSchema.safeParse({
    segment: round.segment,
    gradeYear: round.gradeYear,
    academicYear: round.academicYear,
    subject: round.subject,
    generationEngine: 'whole-exam-v1',
    ...(round.bimester ? { bimester: round.bimester } : {}),
    questionCount: round.questionCount,
    questionSource: round.questionSource,
    objectivePercentage: round.objectivePercentage,
    classLabel: round.classLabel.slice(0, 120),
    contentPlan: contentPlan.filter((item) => item.questionCount > 0),
    ...(planIds.length === 1 ? { curriculumPlanId: planIds[0] } : { curriculumPlanIds: planIds }),
    ...(focusCodes.length ? { focusBnccCodes: focusCodes } : {}),
    recoveryStudentId,
  })
  if (!parsed.success) throw new RecoveryError(parsed.error.issues.map((issue) => issue.message).join(' '), 422)
  return parsed.data
}

/** Prova substituída ou de aluno removido sai das listas sem apagar histórico. */
async function archiveExam(examId: number | null) {
  if (examId) await db.update(generatedExams).set({ archivedAt: new Date(), archiveReason: 'recuperacao_substituida' }).where(eq(generatedExams.id, examId))
}

/**
 * Marca alunos: lê as habilidades fracas de cada um e monta a matriz por
 * capítulo. Nada vai para a fila aqui; a geração começa na Conferência.
 */
export async function flagStudents(round: Round, students: RosterStudent[], viewer: Viewer, inclusionVersion?: string) {
  assertRoundAccess(round, viewer)
  const adding = inclusionVersion !== undefined
  const versionOf = (r: Round) => (r.updatedAt ?? r.createdAt).toISOString()
  if (adding && (round.status === 'aberto' || versionOf(round) !== inclusionVersion)) {
    throw new RecoveryError('A etapa do lote mudou. Atualize a página antes de confirmar a inclusão.', 409)
  }
  if (!adding) assertEditable(round)
  if (round.approvalJob?.state === 'pendente') throw new RecoveryError('Aguarde a geração dos documentos antes de incluir alunos.', 409)
  if (!students.length) throw new RecoveryError('Selecione pelo menos um aluno.')
  const { chapters } = await roundCurriculum(round)
  const diagnosis = await diagnoseStudents(round, viewer, chapters)
  return db.transaction(async tx => {
    const [current] = await tx.select().from(recoveryRounds).where(eq(recoveryRounds.id, round.id)).for('update')
    if (!current) throw new RecoveryError('Lote de recuperação não encontrado.', 404)
    if (adding && (current.status !== round.status || versionOf(current) !== inclusionVersion || current.approvalJob?.state === 'pendente')) {
      throw new RecoveryError('A etapa do lote mudou. Atualize a página antes de confirmar a inclusão.', 409)
    }
    if (!adding) assertEditable(current)
    const existing = await tx.select().from(recoveryStudents).where(eq(recoveryStudents.roundId, round.id))
    const outcome = { planned: 0, withoutSkills: 0, alreadyFlagged: 0 }

    for (const student of students) {
      const current = existing.find((row) => row.classroomStudentId === student.classroomStudentId)
      if (current && current.status !== 'removido' && current.status !== 'sem_habilidades') { outcome.alreadyFlagged += 1; continue }
      const { weak, insufficient } = diagnosis.get(student.classroomStudentId) ?? { weak: [], insufficient: [] }
      const { contentPlan } = buildRecoveryContentPlan(chapters, weak, round.questionCount)
      const values = {
        studentName: student.name, studentEmail: student.email, weakSkills: weak, insufficientSkills: insufficient, bnccPlan: [], contentPlan,
        aeeAdaptation: null, status: contentPlan.length ? 'planejado' as const : 'sem_habilidades' as const, examId: null, jobId: null,
        flaggedBy: viewer.id, flaggedAt: new Date(), updatedAt: new Date(),
      }
      if (current) await tx.update(recoveryStudents).set(values).where(eq(recoveryStudents.id, current.id))
      else await tx.insert(recoveryStudents).values({ roundId: round.id, classroomStudentId: student.classroomStudentId, ...values })
      if (contentPlan.length) outcome.planned += 1
      else outcome.withoutSkills += 1
    }
    if (adding && !outcome.planned) {
      throw new RecoveryError('Nenhum aluno selecionado tem matriz nova para incluir neste lote.', 422)
    }
    await tx.update(recoveryRounds).set({ updatedAt: new Date(), ...(adding ? { status: 'aberto' as const, approvalJob: null } : {}) })
      .where(eq(recoveryRounds.id, round.id))
    return outcome
  })
}

/**
 * Composição do lote (origem, total, proporção). Mudar o total refaz a
 * matriz automática de quem ainda não foi para a fila.
 */
export async function updateComposition(round: Round, input: Partial<RecoveryComposition>) {
  assertEditable(round)
  const composition = clampComposition({ questionSource: round.questionSource, objectivePercentage: round.objectivePercentage, questionCount: round.questionCount, ...input })
  await db.update(recoveryRounds).set({ ...composition, updatedAt: new Date() }).where(eq(recoveryRounds.id, round.id))
  if (composition.questionCount === round.questionCount) return { replanned: 0 }
  const planned = (await activeStudents(round.id)).filter((student) => student.status === 'planejado')
  if (!planned.length) return { replanned: 0 }
  const { chapters } = await roundCurriculum(round)
  for (const student of planned) {
    const { contentPlan } = buildRecoveryContentPlan(chapters, student.weakSkills, composition.questionCount)
    await db.update(recoveryStudents).set({ contentPlan, updatedAt: new Date() }).where(eq(recoveryStudents.id, student.id))
  }
  return { replanned: planned.length }
}

async function getStudent(round: Round, recoveryStudentId: number) {
  const student = await db.query.recoveryStudents.findFirst({ where: and(eq(recoveryStudents.id, recoveryStudentId), eq(recoveryStudents.roundId, round.id)) })
  if (!student) throw new RecoveryError('Aluno não encontrado neste lote.', 404)
  return student
}

async function assertUnpublishedStudent(round: Round, student: typeof recoveryStudents.$inferSelect) {
  if (!student.examId) return
  const exam = await db.query.generatedExams.findFirst({
    where: eq(generatedExams.id, student.examId), columns: { printedAt: true, finalizedAt: true, provaDocId: true },
  })
  if (exam && isPublishedRecoveryExam(exam, round)) throw new RecoveryError('A prova deste aluno já foi aprovada e está protegida.', 409)
}

/** Matriz do aluno ajustada pelo professor na Conferência. */
export async function updateStudentPlan(round: Round, recoveryStudentId: number, contentPlan: RecoveryContentPlanItem[]) {
  assertEditable(round)
  const student = await getStudent(round, recoveryStudentId)
  if (student.status !== 'planejado') throw new RecoveryError('A matriz só pode ser ajustada antes de gerar. Para refazer uma prova já gerada, use "Gerar de novo".', 409)
  const { chapters } = await roundCurriculum(round)
  const problem = validateRecoveryContentPlan(contentPlan, chapters.map((chapter) => chapter.rowIndex), round.questionCount)
  if (problem) throw new RecoveryError(problem, 422)
  await db.update(recoveryStudents).set({ contentPlan: contentPlan.filter((item) => item.questionCount > 0), updatedAt: new Date() }).where(eq(recoveryStudents.id, student.id))
}

/**
 * Envia para a fila todos os alunos com matriz conferida ('planejado').
 * O job sai em nome do professor dono do lote, não de quem clicou: o worker
 * usa job.requestedBy como createdBy/assignedTo da prova, e com a direção
 * clicando o professor recebia 403 na revisão (lote 7, provas 853-856,
 * 26/11/2026).
 */
export async function generatePlanned(round: Round) {
  assertEditable(round)
  const planned = (await activeStudents(round.id)).filter((student) => student.status === 'planejado')
  if (!planned.length) throw new RecoveryError('Nenhum aluno com matriz pronta para gerar.', 409)
  const payloads: Array<{ studentId: number; payload: Awaited<ReturnType<typeof studentExamJobPayload>> }> = []
  for (const student of planned) payloads.push({ studentId: student.id, payload: await studentExamJobPayload(round, student.id, student.contentPlan, focusCodesFor(student.weakSkills)) })
  // Trava o lote e confere que ele não foi arquivado: o arquivamento da
  // recuperação do ano (recoveryYearArchive.ts) trava os mesmos lotes, então
  // ou a fila entra antes (e o arquivamento recusa o lote ocupado) ou o lote
  // já está arquivado e nada entra na fila.
  await db.transaction(async tx => {
    const [current] = await tx.select({ archivedAt: recoveryRounds.archivedAt }).from(recoveryRounds).where(eq(recoveryRounds.id, round.id)).for('update')
    if (!current || current.archivedAt) throw new RecoveryError('O lote de recuperação foi arquivado.', 409)
    for (const { studentId, payload } of payloads) {
      const [job] = await tx.insert(generationJobs).values({ jobType: 'gerar_prova', payload, requestedBy: round.createdBy }).returning({ id: generationJobs.id })
      await tx.update(recoveryStudents).set({ status: 'gerando', jobId: job!.id, examId: null, updatedAt: new Date() }).where(eq(recoveryStudents.id, studentId))
    }
  })
  return { queued: planned.length }
}

/**
 * Volta o aluno para a Conferência (matriz editável) e arquiva a prova atual.
 * Lote antigo sem matriz por capítulo ganha a matriz automática. Aluno sem
 * matriz ("sem habilidades") é diagnosticado de novo: a leitura gravada pode
 * ser de antes de uma correção do planejamento ou das regras (ausente,
 * diagnóstico por capítulo — lote 28, 30/11/2026).
 */
export async function regenerateStudent(round: Round, recoveryStudentId: number, viewer: Viewer) {
  assertEditable(round)
  const student = await getStudent(round, recoveryStudentId)
  await assertUnpublishedStudent(round, student)
  let { weakSkills, insufficientSkills, contentPlan } = student
  if (student.status === 'sem_habilidades' || !contentPlan.length) {
    const { chapters } = await roundCurriculum(round)
    if (student.status === 'sem_habilidades') {
      const fresh = (await diagnoseStudents(round, viewer, chapters)).get(student.classroomStudentId) ?? { weak: [], insufficient: [] }
      weakSkills = fresh.weak
      insufficientSkills = fresh.insufficient
    }
    contentPlan = buildRecoveryContentPlan(chapters, weakSkills, round.questionCount).contentPlan
  }
  if (!weakSkills.length) throw new RecoveryError('Este aluno não tem habilidade nem capítulo abaixo de 60% no período, e não faltou a nenhuma prova do período; não há prova a gerar.', 422)
  await archiveExam(student.examId)
  await db.update(recoveryStudents).set({ aeeAdaptation: null, status: contentPlan.length ? 'planejado' : 'sem_habilidades', weakSkills, insufficientSkills, contentPlan, examId: null, jobId: null, updatedAt: new Date() }).where(eq(recoveryStudents.id, student.id))
}

export async function archivePublishedRecoveryExam(round: Round, studentId: number, examId: number, viewer: Viewer) {
  if (!isStaffSuperuser(viewer.role)) throw new RecoveryError('Só a Coordenação ou a Direção pode substituir uma prova já emitida.', 403)
  await db.transaction(async tx => {
    const [current] = await tx.select().from(recoveryRounds).where(eq(recoveryRounds.id, round.id)).for('update')
    if (!current || current.archivedAt || current.status === 'em_aprovacao' || current.approvalJob?.state === 'pendente') {
      throw new RecoveryError('A etapa deste lote não permite substituir a prova agora.', 409)
    }
    const [student] = await tx.select().from(recoveryStudents)
      .where(and(eq(recoveryStudents.id, studentId), eq(recoveryStudents.roundId, current.id))).for('update')
    if (!student || student.examId !== examId || student.status !== 'gerada') {
      throw new RecoveryError('A prova do aluno mudou. Atualize a página antes de continuar.', 409)
    }
    const [exam] = await tx.select().from(generatedExams).where(eq(generatedExams.id, examId)).for('update')
    if (!exam || exam.archivedAt || !isPublishedRecoveryExam(exam, current)) {
      throw new RecoveryError('Esta prova não está disponível para substituição.', 409)
    }
    const corrections = await tx.select({ status: examCorrections.status }).from(examCorrections)
      .where(eq(examCorrections.examId, examId)).for('update')
    if (corrections.some(correction => correction.status === 'revisado')) {
      throw new RecoveryError('Esta prova já tem correção revisada e não pode ser substituída por este botão.', 409)
    }
    if (!student.contentPlan.length) throw new RecoveryError('A matriz anterior não está disponível para retomar a conferência.', 422)

    const now = new Date()
    await tx.update(generatedExams).set({ archivedAt: now, archivedBy: viewer.id, archiveReason: 'recuperacao_substituida' }).where(eq(generatedExams.id, examId))
    await tx.update(recoveryStudents).set({
      status: 'planejado', examId: null, jobId: null, aeeAdaptation: null, normalReviewHash: null, updatedAt: now,
    }).where(eq(recoveryStudents.id, studentId))
    await tx.update(recoveryRounds).set({ status: 'aberto', approvalJob: null, updatedAt: now }).where(eq(recoveryRounds.id, current.id))
  })
}

export async function removeStudent(round: Round, recoveryStudentId: number) {
  assertEditable(round)
  const student = await getStudent(round, recoveryStudentId)
  await assertUnpublishedStudent(round, student)
  await archiveExam(student.examId)
  await db.update(recoveryStudents).set({ status: 'removido', examId: null, updatedAt: new Date() }).where(eq(recoveryStudents.id, student.id))
}

/**
 * Chamado pelo worker ao concluir o job. Só liga a prova se o job ainda é o
 * vigente do aluno: um job antigo (aluno regenerado ou removido) arquiva a
 * própria prova em vez de sobrescrever a atual.
 */
export async function linkRecoveryExam(recoveryStudentId: number, jobId: number, examId: number) {
  // Lote arquivado não ganha prova nova: a prova gerada fica arquivada.
  const [round] = await db.select({ archivedAt: recoveryRounds.archivedAt }).from(recoveryStudents)
    .innerJoin(recoveryRounds, eq(recoveryRounds.id, recoveryStudents.roundId))
    .where(eq(recoveryStudents.id, recoveryStudentId))
  if (round?.archivedAt) {
    await archiveExam(examId)
    return
  }
  const updated = await db.update(recoveryStudents)
    .set({ examId, status: 'gerada', updatedAt: new Date() })
    .where(and(eq(recoveryStudents.id, recoveryStudentId), eq(recoveryStudents.jobId, jobId), eq(recoveryStudents.status, 'gerando')))
    .returning({ id: recoveryStudents.id })
  if (updated.length) return
  // Retomada do mesmo job (a prova já estava ligada): nada a fazer.
  const current = await db.query.recoveryStudents.findFirst({ where: eq(recoveryStudents.id, recoveryStudentId), columns: { examId: true } })
  if (current?.examId !== examId) await archiveExam(examId)
}

// ---------------------------------------------------------------------------
// Leitura do lote
// ---------------------------------------------------------------------------

export async function roundDetail(round: Round) {
  const students = await db.select({
    student: recoveryStudents,
    jobStatus: generationJobs.status,
    jobError: generationJobs.errorMessage,
    examStatus: generatedExams.status,
    examReviewRevision: recoveryReviewRevision,
    examPrintedAt: generatedExams.printedAt,
    examFinalizedAt: generatedExams.finalizedAt,
    examProvaDocId: generatedExams.provaDocId,
    examQuestionCount: generatedExams.questionCount,
    provaDocUrl: generatedExams.provaDocUrl,
    gabaritoDocUrl: generatedExams.gabaritoDocUrl,
  }).from(recoveryStudents)
    .leftJoin(generationJobs, eq(generationJobs.id, recoveryStudents.jobId))
    .leftJoin(generatedExams, eq(generatedExams.id, recoveryStudents.examId))
    .where(eq(recoveryStudents.roundId, round.id))
    .orderBy(asc(recoveryStudents.studentName))
  const published = (row: typeof students[number]) => isPublishedRecoveryExam({
    printedAt: row.examPrintedAt, finalizedAt: row.examFinalizedAt, provaDocId: row.examProvaDocId,
  }, round)
  const aee = round.status === 'aberto' ? await consultarSituacoesAee(students.filter(row => row.student.status !== 'removido' && !published(row)).map(({ student }) => ({
    classroomStudentId: student.classroomStudentId, name: student.studentName,
  }))) : null
  return {
    round,
    students: students.filter((row) => row.student.status !== 'removido').map((row) => ({
      ...row.student,
      aeeAdaptation: undefined,
      normalReviewHash: undefined,
      normalReviewApproved: Boolean(row.student.normalReviewHash && row.student.normalReviewHash === row.examReviewRevision),
      aee: aee?.get(row.student.classroomStudentId) ?? (row.student.aeeAdaptation ? 'aee' : 'comum'),
      aeeReady: Boolean(row.student.aeeAdaptation),
      pendingAeeProposals: pendingRecoveryProposals(row.student.aeeAdaptation).length,
      aeeApproved: row.student.aeeAdaptation?.approved === true && !pendingRecoveryProposals(row.student.aeeAdaptation).length,
      // O estado de geração vem da fila: um job com erro definitivo aparece como erro.
      generation: row.student.status === 'gerando' ? (row.jobStatus === 'erro' || row.jobStatus === 'cancelado' ? 'erro' : 'na_fila') : null,
      jobError: row.student.status === 'gerando' && row.jobStatus === 'erro' ? row.jobError : null,
      examStatus: row.examStatus,
      printed: Boolean(row.examPrintedAt),
      published: published(row),
      examQuestionCount: row.examQuestionCount,
      provaDocUrl: row.provaDocUrl,
      gabaritoDocUrl: row.gabaritoDocUrl,
    })),
  }
}

// ---------------------------------------------------------------------------
// Envio, devolução e aprovação
// ---------------------------------------------------------------------------

async function activeStudents(roundId: number) {
  return (await db.select().from(recoveryStudents).where(eq(recoveryStudents.roundId, roundId))).filter((student) => student.status !== 'removido')
}

export async function submitRound(round: Round, viewer: Viewer) {
  assertEditable(round)
  const students = await activeStudents(round.id)
  if (students.some((student) => student.status === 'planejado')) throw new RecoveryError('Há alunos com matriz conferida que ainda não foram gerados. Clique em "Gerar provas" ou remova esses alunos antes de enviar.', 409)
  if (students.some((student) => student.status === 'gerando')) throw new RecoveryError('Ainda há provas sendo geradas ou com erro. Gere de novo ou remova esses alunos antes de enviar.', 409)
  if (!students.some((student) => student.status === 'gerada')) throw new RecoveryError('Nenhuma prova gerada neste lote.', 409)
  const ready = students.filter(student => student.status === 'gerada')
  const published = await db.select({ id: generatedExams.id }).from(generatedExams)
    .innerJoin(recoveryStudents, eq(generatedExams.id, recoveryStudents.examId))
    .innerJoin(recoveryRounds, eq(recoveryRounds.id, recoveryStudents.roundId))
    .where(and(eq(recoveryStudents.roundId, round.id), publishedRecoveryExam))
  const publishedIds = new Set(published.map(exam => exam.id))
  const newReady = ready.filter(student => !publishedIds.has(student.examId ?? 0))
  if ((round.approvedAt || round.printedAt) && !newReady.length) throw new RecoveryError('Gere a prova do novo aluno antes de enviar a inclusão.', 409)
  const statuses = await consultarSituacoesAee(newReady.map(student => ({ classroomStudentId: student.classroomStudentId, name: student.studentName })))
  await db.transaction(async tx => {
    const [locked] = await tx.select({ status: recoveryRounds.status }).from(recoveryRounds).where(eq(recoveryRounds.id, round.id)).for('update')
    if (locked?.status !== 'aberto') throw new RecoveryError('O lote mudou. Recarregue a página.', 409)
    const current = await tx.select().from(recoveryStudents).where(eq(recoveryStudents.roundId, round.id)).for('update')
    if (current.some(student => student.status === 'planejado' || student.status === 'gerando')) throw new RecoveryError('Ainda há provas pendentes.', 409)
    const pending = current.filter(item => item.status === 'gerada' && !publishedIds.has(item.examId ?? 0))
    if ((round.approvedAt || round.printedAt) && !pending.length) throw new RecoveryError('Gere a prova do novo aluno antes de enviar a inclusão.', 409)
    for (const student of pending) {
      const status = statuses.get(student.classroomStudentId)
      if (!status || status === 'verificar') throw new RecoveryError(`Confira o vínculo AEE de ${student.studentName} antes de enviar o lote.`, 409)
      if (status !== 'aee') {
        if (student.aeeAdaptation) await tx.update(recoveryStudents).set({ aeeAdaptation: null }).where(eq(recoveryStudents.id, student.id))
        continue
      }
      const adaptation = student.aeeAdaptation
      if (pendingRecoveryProposals(adaptation).length) {
        throw new RecoveryError(`Revise as propostas pendentes de ${student.studentName}. Aceite ou descarte cada uma e aprove a versão adaptada antes de enviar.`, 409)
      }
      if (!student.examId || !adaptation?.approved) {
        throw new RecoveryError(`Abra e aprove a versão adaptada de ${student.studentName} antes de enviar.`, 409)
      }
      const [exam] = await tx.select({ payload: generatedExams.generationPayload }).from(generatedExams).where(eq(generatedExams.id, student.examId)).for('update')
      if (!exam || sourceFingerprint(exam.payload) !== adaptation.source) throw new RecoveryError('A prova base mudou. Revise e aprove novamente a adaptação.', 409)
    }
    await tx.update(recoveryRounds).set({ status: 'em_aprovacao', approvalJob: null, submittedBy: viewer.id, submittedAt: new Date(), updatedAt: new Date() }).where(eq(recoveryRounds.id, round.id))
  })
}

export async function returnRound(round: Round, viewer: Viewer) {
  if (!isStaffSuperuser(viewer.role)) throw new RecoveryError('Só a coordenação ou a direção devolve um lote.', 403)
  if (round.status !== 'em_aprovacao') throw new RecoveryError('Só um lote aguardando aprovação pode ser devolvido.', 409)
  await openRoundForAddition(round, viewer)
}

/**
 * Aprova o lote e gera os Docs de cada prova. Idempotente: prova que já tem
 * Doc é pulada, então uma falha no meio pode ser retomada aprovando de novo.
 */
export async function queueRoundApproval(round: Round, viewer: Viewer) {
  if (!isStaffSuperuser(viewer.role)) throw new RecoveryError('Só a coordenação ou a direção aprova o lote de recuperação.', 403)
  if (round.status !== 'em_aprovacao') throw new RecoveryError('O lote precisa estar aguardando aprovação.', 409)
  if (round.approvalJob?.state === 'pendente') return
  await db.transaction(async tx => {
    const [current] = await tx.select().from(recoveryRounds).where(eq(recoveryRounds.id, round.id)).for('update')
    if (current?.archivedAt) throw new RecoveryError('O lote de recuperação foi arquivado.', 409)
    if (current?.status !== 'em_aprovacao' || current.submittedAt?.getTime() !== round.submittedAt?.getTime()) {
      throw new RecoveryError('O lote mudou desde o envio. Atualize a página antes de aprovar.', 409)
    }
    if (current.approvalJob?.state === 'pendente') return
    await tx.update(recoveryRounds).set({
      approvalJob: { id: randomUUID(), requestedBy: viewer.id, attempts: 0, runAt: new Date().toISOString(), state: 'pendente' },
      updatedAt: new Date(),
    }).where(eq(recoveryRounds.id, current.id))
  })
}

export async function approveRound(round: Round, viewer: Viewer, jobId?: string) {
  if (!isStaffSuperuser(viewer.role)) throw new RecoveryError('Só a coordenação ou a direção aprova o lote de recuperação.', 403)
  if (round.status !== 'em_aprovacao') throw new RecoveryError('O lote precisa estar aguardando aprovação.', 409)
  // A inclusão e a devolução aguardam a aprovação desta versão terminar.
  return db.transaction(async tx => {
    const [locked] = await tx.select().from(recoveryRounds)
      .where(eq(recoveryRounds.id, round.id)).for('update')
    if (locked?.status !== 'em_aprovacao' || locked.submittedAt?.getTime() !== round.submittedAt?.getTime()) {
      throw new RecoveryError('O lote mudou desde o envio. Atualize a página antes de aprovar.', 409)
    }
    const job = locked.approvalJob
    if (jobId && (job?.id !== jobId || job.state !== 'pendente' || Date.parse(job.runAt) > Date.now())) {
      throw new RecoveryError('A solicitação de aprovação mudou.', 409)
    }
    const students = await tx.select().from(recoveryStudents).where(and(
      eq(recoveryStudents.roundId, locked.id), eq(recoveryStudents.status, 'gerada'), isNotNull(recoveryStudents.examId),
    ))
    if (!students.length) throw new RecoveryError('Nenhuma prova gerada neste lote.', 409)
    const exams = await tx.select().from(generatedExams).where(inArray(generatedExams.id, students.map((student) => student.examId!)))
    const failures: string[] = []
    let canRetry = true
    for (const exam of exams) {
      if (isPublishedRecoveryExam(exam, locked)) continue
      const adaptation = students.find(student => student.examId === exam.id)?.aeeAdaptation
      try {
        if (adaptation && (!adaptation.approved || pendingRecoveryProposals(adaptation).length || sourceFingerprint(exam.generationPayload) !== adaptation.source)) {
          throw new Error('A versão adaptada precisa ser revisada novamente.')
        }
        if (exam.provaDocId && exam.gabaritoDocId && exam.mapaDocId && (!adaptation || adaptation.publishedVersion === adaptation.version)) continue
        const original = exam.generationPayload as ExamGenerationResult
        const payload = adaptation ? adaptedRecoveryPayload(original, adaptation) : original
        const docs = await generateExamDocs(payload, { segment: exam.segment, gradeYear: exam.gradeYear, subject: exam.subject, bimester: exam.bimester, examKind: 'recuperacao', recoveryAee: Boolean(adaptation), nameSuffix: `nº ${exam.id}`, periodLabel: periodLabel(round.bimester, round.semester) })
        await tx.update(generatedExams).set({
          status: 'aprovado', reviewedAt: new Date(), finalizedAt: new Date(),
          driveFolderId: docs.driveFolderId, provaDocId: docs.prova.docId, provaDocUrl: docs.prova.url,
          gabaritoDocId: docs.gabarito.docId, gabaritoDocUrl: docs.gabarito.url, mapaDocId: docs.mapa.docId, mapaDocUrl: docs.mapa.url,
        }).where(eq(generatedExams.id, exam.id))
        if (adaptation) {
          const student = students.find(item => item.examId === exam.id)!
          await tx.update(recoveryStudents).set({
            aeeAdaptation: { ...adaptation, publishedVersion: adaptation.version },
          }).where(eq(recoveryStudents.id, student.id))
        }
      } catch (error) {
        console.error(`[recovery] falha ao gerar documentos da prova ${exam.id}:`, error)
        canRetry &&= isTransientGoogleError(error)
        const student = students.find((item) => item.examId === exam.id)
        failures.push(`${student?.studentName ?? `prova ${exam.id}`}: ${error instanceof Error ? error.message : 'erro no Google Docs'}`)
        if (jobId && isTransientGoogleError(error)) break
      }
    }
    if (failures.length) {
      if (job && jobId) {
        const attempts = job.attempts + 1
        const retry = canRetry && attempts < 5
        const runAt = new Date(Date.now() + Math.min(4, 2 ** (attempts - 1)) * 60_000).toISOString()
        await tx.update(recoveryRounds).set({
          approvalJob: { ...job, attempts, runAt, state: retry ? 'pendente' : 'erro',
            error: retry ? undefined : failures.join(' · ').slice(0, 1500) },
          updatedAt: new Date(),
        }).where(eq(recoveryRounds.id, round.id))
      }
      return { approved: false, failures }
    }
    await tx.update(recoveryRounds).set({ status: 'aprovado', approvalJob: null, approvedBy: viewer.id, approvedAt: new Date(), updatedAt: new Date() }).where(eq(recoveryRounds.id, round.id))
    return { approved: true, failures }
  })
}

// ---------------------------------------------------------------------------
// Fila de impressão
// ---------------------------------------------------------------------------

/** Provas aprovadas do lote, em ordem alfabética, com o Doc de cada documento. */
export async function printableExams(round: Round) {
  if (!round.approvedAt && !round.printedAt && round.status !== 'aprovado' && round.status !== 'impresso') {
    throw new RecoveryError('O lote ainda não foi aprovado pela coordenação.', 409)
  }
  return db.select({ studentName: recoveryStudents.studentName, classroomStudentId: recoveryStudents.classroomStudentId, studentEmail: recoveryStudents.studentEmail, examId: generatedExams.id, provaDocId: generatedExams.provaDocId, gabaritoDocId: generatedExams.gabaritoDocId })
    .from(recoveryStudents)
    .innerJoin(generatedExams, eq(generatedExams.id, recoveryStudents.examId))
    .innerJoin(recoveryRounds, eq(recoveryRounds.id, recoveryStudents.roundId))
    .where(and(
      eq(recoveryStudents.roundId, round.id), eq(recoveryStudents.status, 'gerada'), isNotNull(generatedExams.provaDocId),
      or(eq(recoveryRounds.status, 'aprovado'), publishedRecoveryExam),
    ))
    .orderBy(asc(recoveryStudents.studentName))
}

export async function markPrinted(round: Round, viewer: Viewer, examIds: number[]) {
  if (round.status !== 'aprovado' || !examIds.length) return
  await db.transaction(async tx => {
    const [current] = await tx.select({ status: recoveryRounds.status, approvedAt: recoveryRounds.approvedAt })
      .from(recoveryRounds).where(eq(recoveryRounds.id, round.id)).for('update')
    if (current?.status !== 'aprovado' || current.approvedAt?.getTime() !== round.approvedAt?.getTime()) return
    const now = new Date()
    await tx.update(generatedExams).set({ status: 'impresso', printedAt: now })
      .where(and(inArray(generatedExams.id, examIds), isNull(generatedExams.printedAt)))
    await tx.update(recoveryRounds).set({ status: 'impresso', printedBy: viewer.id, printedAt: now, updatedAt: now })
      .where(eq(recoveryRounds.id, round.id))
  })
}
