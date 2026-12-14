import { createHash, randomBytes } from 'crypto'
import { and, asc, desc, eq, inArray, isNotNull, or, sql, type SQL } from 'drizzle-orm'
import { db } from '@/db/client'
import { essayPrompts, essaySheets, examCorrections, generatedExams, users } from '@/db/schema'
import { isStaffSuperuser } from '@/lib/auth/roles'
import { isInsufficientScopeError, listMyCourses, listStudentsInCourse } from '@/lib/classroom/classroomClient'
import type { EssayPromptDraft } from './essayPromptDraft'
import type { EssayPromptReview } from './essayPromptReview'
import type { EssaySegment } from './essayRubric'
import { ESSAY_SHEET_LAYOUT } from './essaySheetPdf'

export class EssayStoreError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
    this.name = 'EssayStoreError'
  }
}

export type StoredReview = EssayPromptReview & { draftHash: string; reviewedAt: string }
export type EssayRosterStudent = { classroomStudentId: string; name: string; email: string | null }
export type EssayCourseOption = { id: string; name: string; source: 'classroom' | 'prova-tri' }

/** Hash do draft já validado pelo zod: mesma ordem de chaves no servidor. */
export function draftHash(draft: EssayPromptDraft) {
  return createHash('sha256').update(JSON.stringify(draft)).digest('hex')
}

/** Só salva a proposta que o agente revisou exatamente como está e sem bloqueio. */
export function assertSavableReview(draft: EssayPromptDraft, review: StoredReview | null | undefined) {
  if (!review) throw new EssayStoreError(409, 'Revise a proposta com o agente antes de salvar.')
  if (review.draftHash !== draftHash(draft)) throw new EssayStoreError(409, 'A proposta mudou depois da revisão. Revise de novo antes de salvar.')
  if (review.verdict === 'precisa_corrigir') throw new EssayStoreError(409, 'A revisão apontou itens para corrigir. Ajuste e revise de novo.')
}

export async function currentUserByEmail(email: string) {
  const user = await db.query.users.findFirst({ where: eq(users.email, email) })
  if (!user) throw new EssayStoreError(401, 'Usuário não encontrado.')
  return user
}

type Viewer = { id: number; role: string }

export async function createEssayPrompt(viewer: Viewer, input: { academicYear: number; segment: EssaySegment; gradeYear: number; bimester: number; draft: EssayPromptDraft; review: StoredReview }) {
  assertSavableReview(input.draft, input.review)
  const [row] = await db.insert(essayPrompts).values({
    academicYear: input.academicYear,
    segment: input.segment,
    gradeYear: input.gradeYear,
    bimester: input.bimester,
    genre: input.draft.genre,
    draft: input.draft,
    review: input.review,
    createdBy: viewer.id,
  }).returning({ id: essayPrompts.id })
  return row!.id
}

export async function getEssayPrompt(viewer: Viewer, id: number) {
  const prompt = await db.query.essayPrompts.findFirst({ where: eq(essayPrompts.id, id) })
  if (!prompt) throw new EssayStoreError(404, 'Proposta não encontrada.')
  if (prompt.createdBy !== viewer.id && !isStaffSuperuser(viewer.role)) throw new EssayStoreError(403, 'Você não tem acesso a esta proposta.')
  return prompt
}

export async function listEssayPrompts(viewer: Viewer) {
  return db.select({
    id: essayPrompts.id,
    academicYear: essayPrompts.academicYear,
    segment: essayPrompts.segment,
    gradeYear: essayPrompts.gradeYear,
    bimester: essayPrompts.bimester,
    genre: essayPrompts.genre,
    draft: essayPrompts.draft,
    status: essayPrompts.status,
    courseName: essayPrompts.courseName,
    createdAt: essayPrompts.createdAt,
    sheets: sql<number>`(select count(*)::int from ${essaySheets} where ${essaySheets.essayPromptId} = ${essayPrompts.id} and ${essaySheets.status} <> 'anulada')`,
    received: sql<number>`(select count(*)::int from essay_submissions s where s.essay_prompt_id = ${essayPrompts.id})`,
    toReview: sql<number>`(select count(*)::int from essay_submissions s where s.essay_prompt_id = ${essayPrompts.id} and s.status <> 'aprovada')`,
    approved: sql<number>`(select count(*)::int from essay_submissions s where s.essay_prompt_id = ${essayPrompts.id} and s.status = 'aprovada')`,
  }).from(essayPrompts)
    .where(isStaffSuperuser(viewer.role) ? undefined : eq(essayPrompts.createdBy, viewer.id))
    .orderBy(desc(essayPrompts.createdAt))
    .limit(100)
}

export async function listEssaySheets(promptId: number) {
  return db.query.essaySheets.findMany({ where: eq(essaySheets.essayPromptId, promptId), orderBy: [asc(essaySheets.studentNameSnapshot)] })
}

/** Sem Google, a lista vem das provas do prova-tri: professor só vê as turmas das provas dele. */
function ownExamsCondition(viewer: Viewer): SQL | undefined {
  return isStaffSuperuser(viewer.role) ? undefined : or(eq(generatedExams.createdBy, viewer.id), eq(generatedExams.assignedTo, viewer.id))
}

/**
 * Turmas para vincular. Com login Google, as turmas do Classroom; sem ele
 * (ou em ambiente sem OAuth), as turmas que o prova-tri já importou.
 */
export async function listEssayCourses(viewer: Viewer, googleAccessToken: string | undefined, scope?: { segment: EssaySegment; gradeYear: number }): Promise<EssayCourseOption[]> {
  if (googleAccessToken) {
    try {
      const courses = await listMyCourses(googleAccessToken)
      return courses.filter((course) => course.courseState === 'ACTIVE').map((course) => ({ id: course.id, name: [course.name, course.section].filter(Boolean).join(' · '), source: 'classroom' }))
    } catch (err) {
      if (!isInsufficientScopeError(err)) console.error('[essays/courses] falha ao listar turmas do Classroom')
    }
  }
  const conditions: Array<SQL | undefined> = [isNotNull(generatedExams.classroomCourseId), isNotNull(examCorrections.classroomStudentId), ownExamsCondition(viewer)]
  if (scope) conditions.push(eq(generatedExams.segment, scope.segment), eq(generatedExams.gradeYear, scope.gradeYear))
  const rows = await db.select({
    courseId: generatedExams.classroomCourseId,
    gradeYear: sql<number>`max(${generatedExams.gradeYear})`,
    segment: sql<string>`max(${generatedExams.segment})`,
    subject: sql<string>`(array_agg(${generatedExams.subject} order by ${generatedExams.createdAt} desc))[1]`,
    lastExamAt: sql<string>`max(${generatedExams.createdAt})`,
    students: sql<number>`count(distinct ${examCorrections.classroomStudentId})::int`,
  }).from(examCorrections)
    .innerJoin(generatedExams, eq(generatedExams.id, examCorrections.examId))
    .where(and(...conditions))
    .groupBy(generatedExams.classroomCourseId)
  return rows
    .filter((row) => row.courseId)
    .map((row) => ({ ...row, isPortuguese: /portugu|reda/i.test(row.subject) }))
    // Português primeiro, depois as turmas usadas mais recentemente.
    .sort((a, b) => Number(b.isPortuguese) - Number(a.isPortuguese) || String(b.lastExamAt).localeCompare(String(a.lastExamAt)))
    .map((row) => {
      const grade = row.segment === 'ensino-medio' ? `${row.gradeYear}ª série` : `${row.gradeYear}º ano`
      const date = new Date(row.lastExamAt).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
      return { id: row.courseId!, name: `${row.subject} · ${grade} · última prova em ${date} · ${row.students} alunos`, source: 'prova-tri' as const }
    })
}

export async function loadEssayRoster(viewer: Viewer, courseId: string, googleAccessToken: string | undefined): Promise<EssayRosterStudent[]> {
  // Com login Google a lista vem só do Classroom: cair no banco aqui congelaria
  // folhas com uma lista antiga (sem os alunos novos) sem ninguém perceber.
  if (googleAccessToken) {
    try {
      return await listStudentsInCourse(googleAccessToken, courseId)
    } catch (err) {
      if (isInsufficientScopeError(err)) throw new EssayStoreError(401, 'Sua conta Google precisa autorizar o acesso à turma de novo. Saia e entre com o Google outra vez.')
      console.error('[essays/roster] falha ao buscar roster no Classroom')
      throw new EssayStoreError(502, 'Não consegui buscar os alunos no Google Classroom. Tente de novo em instantes.')
    }
  }
  const rows = await db.select({
    classroomStudentId: examCorrections.classroomStudentId,
    name: examCorrections.studentName,
    email: examCorrections.studentEmail,
    id: examCorrections.id,
  }).from(examCorrections)
    .innerJoin(generatedExams, eq(generatedExams.id, examCorrections.examId))
    .where(and(eq(generatedExams.classroomCourseId, courseId), isNotNull(examCorrections.classroomStudentId), ownExamsCondition(viewer)))
    .orderBy(desc(examCorrections.id))
  const latest = new Map<string, EssayRosterStudent>()
  for (const row of rows) if (!latest.has(row.classroomStudentId!)) latest.set(row.classroomStudentId!, { classroomStudentId: row.classroomStudentId!, name: row.name, email: row.email })
  return [...latest.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
}

/** Congela os alunos da turma: cria uma folha por aluno que ainda não tem. Idempotente. */
export async function snapshotEssaySheets(viewer: Viewer, promptId: number, course: { id: string; name: string }, roster: EssayRosterStudent[]) {
  return db.transaction(async (tx) => {
    const prompt = await tx.query.essayPrompts.findFirst({ where: eq(essayPrompts.id, promptId) })
    if (!prompt) throw new EssayStoreError(404, 'Proposta não encontrada.')
    if (prompt.classroomCourseId && prompt.classroomCourseId !== course.id) throw new EssayStoreError(409, 'Esta proposta já está vinculada a outra turma.')
    if (!prompt.classroomCourseId) await tx.update(essayPrompts).set({ classroomCourseId: course.id, courseName: course.name, updatedAt: new Date() }).where(eq(essayPrompts.id, promptId))
    const existing = await tx.query.essaySheets.findMany({ where: and(eq(essaySheets.essayPromptId, promptId), inArray(essaySheets.status, ['pronta', 'emitida'])) })
    // Turma sem alunos encontrados: só é erro quando a proposta ainda não tem nenhuma folha.
    if (!roster.length && !existing.length) throw new EssayStoreError(422, 'Não encontrei alunos nesta turma para gerar folhas.')
    const active = new Set(existing.map((sheet) => sheet.classroomStudentId))
    const missing = roster.filter((student) => !active.has(student.classroomStudentId))
    if (missing.length) {
      await tx.insert(essaySheets).values(missing.map((student) => ({
        essayPromptId: promptId,
        classroomStudentId: student.classroomStudentId,
        studentNameSnapshot: student.name,
        studentEmailSnapshot: student.email,
        publicId: randomBytes(18).toString('base64url'),
        layoutVersion: ESSAY_SHEET_LAYOUT,
        issuedBy: viewer.id,
      })))
    }
    // Folha emitida antes de o Google liberar o e-mail do aluno: completa agora.
    const emailById = new Map(roster.filter((student) => student.email).map((student) => [student.classroomStudentId, student.email!]))
    for (const sheet of existing) {
      const email = emailById.get(sheet.classroomStudentId)
      if (email && email !== sheet.studentEmailSnapshot) await tx.update(essaySheets).set({ studentEmailSnapshot: email }).where(eq(essaySheets.id, sheet.id))
    }
    return { created: missing.length, total: existing.length + missing.length }
  })
}
