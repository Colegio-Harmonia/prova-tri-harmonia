import { readFile } from 'fs/promises'
import { asc, eq } from 'drizzle-orm'
import { db } from '@/db/client'
import { essaySheets, essaySubmissions } from '@/db/schema'
import type { EssayAnalysis } from './essayAnalysis'
import { essayPromptDraftSchema } from './essayPromptDraft'
import { EssayStoreError, getEssayPrompt } from './essayPromptStore'
import { buildEssayRubric, type EssayRubric } from './essayRubric'
import { resolveEssayImagePath } from './essayScanImport'
import type { TeacherReview } from './essayGrading'
import type { EssayTranscription } from './essayTranscription'
import { loadPlannedEssayUnits } from './plannedEssayUnits'

type Viewer = { id: number; role: string }

/** Análise guarda a régua usada, para a nota não mudar se o planejamento mudar depois. */
export type StoredAnalysis = EssayAnalysis & { rubric: EssayRubric; model?: string }

export function gradeLabelFor(segment: string, gradeYear: number) {
  return segment === 'ensino-medio' ? `${gradeYear}ª série do Ensino Médio` : `${gradeYear}º ano`
}

/** Redação com proposta, aluno e régua; respeita o mesmo acesso da proposta. */
export async function loadSubmissionContext(viewer: Viewer, submissionId: number) {
  const submission = await db.query.essaySubmissions.findFirst({ where: eq(essaySubmissions.id, submissionId) })
  if (!submission) throw new EssayStoreError(404, 'Redação não encontrada.')
  const prompt = await getEssayPrompt(viewer, submission.essayPromptId)
  const sheet = await db.query.essaySheets.findFirst({ where: eq(essaySheets.id, submission.essaySheetId) })
  if (!sheet) throw new EssayStoreError(404, 'Folha não encontrada.')
  const draft = essayPromptDraftSchema.parse(prompt.draft)
  const analysis = submission.analysis as StoredAnalysis | null
  const rubric = analysis?.rubric ?? buildEssayRubric({
    segment: prompt.segment, gradeYear: prompt.gradeYear, bimester: prompt.bimester,
    units: await loadPlannedEssayUnits({ academicYear: prompt.academicYear, segment: prompt.segment, gradeYear: prompt.gradeYear, bimester: prompt.bimester }),
  })
  return {
    submission,
    prompt,
    sheet,
    draft,
    rubric,
    gradeLabel: gradeLabelFor(prompt.segment, prompt.gradeYear),
    transcription: submission.transcription as EssayTranscription | null,
    analysis,
    teacherReview: submission.teacherReview as TeacherReview | null,
  }
}

export async function readSubmissionImage(imageKey: string) {
  return readFile(resolveEssayImagePath(imageKey))
}

export async function listPromptSubmissions(promptId: number) {
  return db.select({
    id: essaySubmissions.id,
    sheetId: essaySubmissions.essaySheetId,
    status: essaySubmissions.status,
    finalGrade: essaySubmissions.finalGrade,
    qualityScore: essaySubmissions.qualityScore,
    studentName: essaySheets.studentNameSnapshot,
  }).from(essaySubmissions)
    .innerJoin(essaySheets, eq(essaySheets.id, essaySubmissions.essaySheetId))
    .where(eq(essaySubmissions.essayPromptId, promptId))
    .orderBy(asc(essaySheets.studentNameSnapshot))
}

/** Dados da devolutiva de uma redação aprovada. */
export async function loadFeedbackInput(viewer: Viewer, submissionId: number) {
  const context = await loadSubmissionContext(viewer, submissionId)
  if (context.submission.status !== 'aprovada' || context.submission.finalGrade === null || !context.transcription || !context.teacherReview) {
    throw new EssayStoreError(409, 'A devolutiva só sai depois que a correção é aprovada.')
  }
  return {
    studentName: context.sheet.studentNameSnapshot,
    gradeLabel: context.gradeLabel,
    bimester: context.prompt.bimester,
    academicYear: context.prompt.academicYear,
    draft: context.draft,
    rubric: context.rubric,
    transcription: context.transcription,
    analysis: context.analysis,
    review: context.teacherReview,
    finalGrade: context.submission.finalGrade,
    image: await readSubmissionImage(context.submission.imageKey),
  }
}
