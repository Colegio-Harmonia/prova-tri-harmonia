import { notFound, redirect } from 'next/navigation'
import { auth } from '@/auth/auth'
import { markCriteria, scoredCriteria } from '@/lib/essays/essayAnalysis'
import { currentUserByEmail, EssayStoreError } from '@/lib/essays/essayPromptStore'
import { ESSAY_CRITERION_LABELS } from '@/lib/essays/essayRubric'
import { essayWritingGeometry } from '@/lib/essays/essaySheetPdf'
import { listPromptSubmissions, loadSubmissionContext } from '@/lib/essays/essaySubmissionStore'
import CorrectionWorkspace from './correction-workspace'

export const dynamic = 'force-dynamic'

export default async function EssayCorrectionPage(props: { params: Promise<{ promptId: string; submissionId: string }> }) {
  const session = await auth()
  if (!session?.user?.email) redirect('/login')
  const params = await props.params
  const submissionId = Number(params.submissionId)
  if (!Number.isInteger(submissionId)) notFound()

  let context
  try {
    context = await loadSubmissionContext(await currentUserByEmail(session.user.email), submissionId)
  } catch (error) {
    if (error instanceof EssayStoreError && (error.status === 404 || error.status === 403)) notFound()
    throw error
  }
  if (String(context.prompt.id) !== params.promptId) notFound()

  const { rubric, draft } = context
  const siblings = await listPromptSubmissions(context.prompt.id)
  const position = siblings.findIndex((item) => item.id === submissionId)
  const criterionLabels = Object.fromEntries(markCriteria(rubric).map((id) => [id, rubric.kind === 'enem' ? `${id} · ${rubric.competencies.find((competency) => competency.id === id)?.label ?? id}` : ESSAY_CRITERION_LABELS[id as keyof typeof ESSAY_CRITERION_LABELS]?.label ?? id]))

  return <CorrectionWorkspace
    submissionId={submissionId}
    promptId={context.prompt.id}
    studentName={context.sheet.studentNameSnapshot}
    status={context.submission.status}
    scale={rubric.kind}
    scoredCriteria={scoredCriteria(rubric)}
    criterionLabels={criterionLabels}
    geometry={essayWritingGeometry(draft.lines)}
    totalLines={draft.lines}
    minimumLines={draft.minimumLines}
    transcription={context.transcription}
    analysis={context.analysis}
    teacherReview={context.teacherReview}
    finalGrade={context.submission.finalGrade}
    previousId={position > 0 ? siblings[position - 1]!.id : null}
    nextId={position >= 0 && position < siblings.length - 1 ? siblings[position + 1]!.id : null}
  />
}
