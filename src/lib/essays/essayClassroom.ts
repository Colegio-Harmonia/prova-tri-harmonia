import { and, eq, inArray, sql } from 'drizzle-orm'
import { db } from '@/db/client'
import { essayPrompts, essaySheets, essaySubmissions } from '@/db/schema'
import { courseWorkMaterialExists, createCourseWork, createIndividualLinkMaterial, isInsufficientScopeError, isUnavailableCourseWorkError, summarizeClassroomApiError, listSubmissions, patchAndReturnGrade, updateCourseWorkMaxPoints } from '@/lib/classroom/classroomClient'
import { driveViewUrl } from './essayFeedbackDrive'
import { FeedbackNotReadyError, feedbackIsFresh, prepareFeedback } from './essayFeedbackPrep'
import { CLASSROOM_MAX_POINTS, gradeOnClassroomScale } from '@/lib/classroom/gradeScale'
import { essayPromptDraftSchema } from './essayPromptDraft'
import { EssayStoreError, getEssayPrompt } from './essayPromptStore'

type Viewer = { id: number; role: string }

export function essayCourseWorkTitle(theme: string, genre: string) {
  const base = `Redação · ${genre}: ${theme}`
  return base.length > 120 ? `${base.slice(0, 117)}…` : base
}

/** Cria a atividade uma vez só, mesmo com dois cliques simultâneos (trava por proposta). */
async function ensureCourseWork(params: { accessToken: string; promptId: number; courseId: string; title: string; previousCourseWorkId?: string | null }) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${-params.promptId})`)
    const current = await tx.query.essayPrompts.findFirst({ where: eq(essayPrompts.id, params.promptId) })
    const currentId = current?.classroomCourseWorkId ?? null
    if (currentId && currentId !== params.previousCourseWorkId) return currentId
    const created = await createCourseWork(params.accessToken, params.courseId, {
      title: params.title,
      description: 'Redação manuscrita aplicada em papel e corrigida no Prova-TRI. A devolutiva com as marcas é entregue pela professora.',
      maxPoints: CLASSROOM_MAX_POINTS,
    })
    await tx.update(essayPrompts).set({ classroomCourseWorkId: created.id, updatedAt: new Date() }).where(eq(essayPrompts.id, params.promptId))
    return created.id
  })
}

export type EssayGradeReturnReport = {
  granted: number
  feedbackDelivered: number
  skippedNotApproved: number
  errors: Array<{ studentName: string; message: string }>
  recreatedCourseWork: boolean
}

/**
 * Lança no Classroom a nota (0 a 10 vira 0 a 100) de cada redação aprovada.
 * Redação ainda não aprovada é pulada, nunca lançada pela metade.
 * Com submissionIds, lança só esse lote (a tela manda a turma em lotes
 * pequenos para nenhuma requisição ficar longa).
 */
export async function returnEssayGrades(viewer: Viewer, promptId: number, accessToken: string, options: { includeFeedback?: boolean; submissionIds?: number[] } = {}): Promise<EssayGradeReturnReport> {
  const includeFeedback = options.includeFeedback ?? true
  const prompt = await getEssayPrompt(viewer, promptId)
  if (!prompt.classroomCourseId) throw new EssayStoreError(409, 'Vincule a turma do Classroom antes de lançar as notas.')
  const draft = essayPromptDraftSchema.parse(prompt.draft)
  const rows = await db.select({
    id: essaySubmissions.id, status: essaySubmissions.status, finalGrade: essaySubmissions.finalGrade,
    studentId: essaySheets.classroomStudentId, studentName: essaySheets.studentNameSnapshot, studentEmail: essaySheets.studentEmailSnapshot,
    feedbackDriveFileId: essaySubmissions.feedbackDriveFileId, feedbackMaterialId: essaySubmissions.feedbackMaterialId,
    feedbackPreparedAt: essaySubmissions.feedbackPreparedAt, approvedAt: essaySubmissions.approvedAt,
  }).from(essaySubmissions)
    .innerJoin(essaySheets, eq(essaySheets.id, essaySubmissions.essaySheetId))
    .where(options.submissionIds ? and(eq(essaySubmissions.essayPromptId, promptId), inArray(essaySubmissions.id, options.submissionIds)) : eq(essaySubmissions.essayPromptId, promptId))
  const eligible = rows.filter((row) => row.status === 'aprovada' && row.finalGrade !== null)
  const report: EssayGradeReturnReport = { granted: 0, feedbackDelivered: 0, skippedNotApproved: rows.length - eligible.length, errors: [], recreatedCourseWork: false }
  if (!eligible.length) return report

  const title = essayCourseWorkTitle(draft.theme, draft.genre)
  let courseWorkId = await ensureCourseWork({ accessToken, promptId, courseId: prompt.classroomCourseId, title })
  let submissions
  try {
    await updateCourseWorkMaxPoints(accessToken, prompt.classroomCourseId, courseWorkId, CLASSROOM_MAX_POINTS)
    submissions = await listSubmissions(accessToken, prompt.classroomCourseId, courseWorkId)
  } catch (error) {
    if (!isUnavailableCourseWorkError(error)) throw error
    // A atividade foi apagada no Classroom: cria outra e segue.
    courseWorkId = await ensureCourseWork({ accessToken, promptId, courseId: prompt.classroomCourseId, title, previousCourseWorkId: courseWorkId })
    report.recreatedCourseWork = true
    submissions = await listSubmissions(accessToken, prompt.classroomCourseId, courseWorkId)
  }
  const submissionByStudent = new Map(submissions.map((item) => [item.userId, item.submissionId]))

  for (const row of eligible) {
    const submissionId = submissionByStudent.get(row.studentId)
    if (!submissionId) { report.errors.push({ studentName: row.studentName, message: 'Aluno não encontrado na atividade do Classroom (pode ter saído da turma).' }); continue }
    // Devolutiva antes da nota: falha na devolutiva não impede a nota, mas é relatada.
    if (includeFeedback) {
      try {
        // Normalmente já preparada pela fila na aprovação; senão, prepara agora.
        const fileId = feedbackIsFresh(row) ? row.feedbackDriveFileId! : await prepareFeedback(viewer, row.id)
        // Relançamento atualiza o arquivo; o material já publicado continua valendo.
        const exists = row.feedbackMaterialId ? await courseWorkMaterialExists(accessToken, prompt.classroomCourseId, row.feedbackMaterialId) : false
        if (!exists) {
          const materialId = await createIndividualLinkMaterial(accessToken, prompt.classroomCourseId, {
            title: `Devolutiva da redação · ${row.studentName}`,
            description: `${title}\nSua redação corrigida, com as marcas e os próximos passos. Só você vê este material.`,
            studentId: row.studentId,
            url: driveViewUrl(fileId),
            linkTitle: 'Devolutiva da redação (PDF)',
          })
          await db.update(essaySubmissions).set({ feedbackMaterialId: materialId, feedbackAttachedAt: new Date() }).where(eq(essaySubmissions.id, row.id))
        }
        report.feedbackDelivered += 1
      } catch (error) {
        if (isInsufficientScopeError(error)) throw error
        const reason = error instanceof FeedbackNotReadyError && error.message === 'sem e-mail do aluno' ? 'o aluno não tem e-mail na lista da turma; clique em Atualizar alunos' : 'falha ao enviar o PDF ao Drive ou publicar no Classroom'
        const detail = (error as { response?: { data?: unknown } })?.response?.data
        console.error('[essays/classroom] devolutiva não entregue:', error instanceof Error ? error.message.slice(0, 200) : 'erro', detail ? JSON.stringify(detail).slice(0, 600) : '')
        report.errors.push({ studentName: row.studentName, message: `Devolutiva não publicada (${reason}); a nota segue.` })
      }
    }
    try {
      await patchAndReturnGrade(accessToken, prompt.classroomCourseId, courseWorkId, submissionId, gradeOnClassroomScale(row.finalGrade!))
      await db.update(essaySubmissions).set({ gradeReturnedAt: new Date() }).where(and(eq(essaySubmissions.id, row.id), eq(essaySubmissions.status, 'aprovada')))
      report.granted += 1
    } catch (error) {
      if (isInsufficientScopeError(error)) throw error
      console.error('[essays/classroom] nota não lançada:', summarizeClassroomApiError(error))
      report.errors.push({ studentName: row.studentName, message: 'Erro ao lançar esta nota no Classroom.' })
    }
  }
  return report
}
