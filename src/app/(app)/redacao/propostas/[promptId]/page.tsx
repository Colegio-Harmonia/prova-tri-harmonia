import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { auth } from '@/auth/auth'
import { essayPromptDraftSchema } from '@/lib/essays/essayPromptDraft'
import { currentUserByEmail, EssayStoreError, getEssayPrompt, listEssaySheets, type StoredReview } from '@/lib/essays/essayPromptStore'
import { SheetPreview } from '../../essay-prompt-studio'
import EssayEmissionPanel from './emission-panel'
import ScanPanel from './scan-panel'
import ClassResults from './class-results'
import { computeClassPanel, loadClassPanelRows } from '@/lib/essays/essayClassPanel'
import { buildEssayRubric } from '@/lib/essays/essayRubric'
import { loadPlannedEssayUnits } from '@/lib/essays/plannedEssayUnits'
import EssayStepper from '../../essay-stepper'
import { listPromptSubmissions } from '@/lib/essays/essaySubmissionStore'

export const dynamic = 'force-dynamic'

const VERDICT = { adequada: 'adequada', ajustes_recomendados: 'ajustes recomendados', precisa_corrigir: 'precisa corrigir' } as const

export default async function EssayPromptPage(props: { params: Promise<{ promptId: string }> }) {
  const session = await auth()
  if (!session?.user?.email) redirect('/login')
  const promptId = Number((await props.params).promptId)
  if (!Number.isInteger(promptId)) notFound()

  let prompt
  try {
    prompt = await getEssayPrompt(await currentUserByEmail(session.user.email), promptId)
  } catch (error) {
    if (error instanceof EssayStoreError && (error.status === 404 || error.status === 403)) notFound()
    throw error
  }
  const draft = essayPromptDraftSchema.parse(prompt.draft)
  const review = prompt.review as StoredReview | null
  const sheets = await listEssaySheets(promptId)
  const submissions = await listPromptSubmissions(promptId)
  const emittedSheets = sheets.filter((sheet) => sheet.status === 'emitida').length
  const gradeLabel = prompt.segment === 'ensino-medio' ? `${prompt.gradeYear}ª série EM` : `${prompt.gradeYear}º ano`

  const panelRows = submissions.length ? await loadClassPanelRows(promptId) : []
  const rubricForPanel = panelRows.find((row) => row.analysis)?.analysis as { rubric?: Parameters<typeof computeClassPanel>[0] } | undefined
  const classPanel = panelRows.length
    ? computeClassPanel(rubricForPanel?.rubric ?? buildEssayRubric({ segment: prompt.segment, gradeYear: prompt.gradeYear, bimester: prompt.bimester, units: await loadPlannedEssayUnits({ academicYear: prompt.academicYear, segment: prompt.segment, gradeYear: prompt.gradeYear, bimester: prompt.bimester }) }), panelRows)
    : null
  const current = !emittedSheets ? 'folhas' : submissions.length ? 'correcao' : 'scan'
  const done = [
    'proposta',
    ...(emittedSheets ? ['folhas'] : []),
    ...(submissions.length ? ['scan'] : []),
    ...(submissions.length && submissions.every((item) => item.status === 'aprovada') ? ['correcao'] : []),
  ] as Array<'proposta' | 'folhas' | 'scan' | 'correcao'>
  return <div className="space-y-5">
    <EssayStepper current={current} done={done} />
    <div>
      <Link href="/redacao?aba=propostas" className="text-sm text-content-secondary underline">Propostas salvas</Link>
      <h1 className="mt-1 text-lg font-semibold">{draft.theme}</h1>
      <p className="mt-1 text-sm text-content-secondary">
        {gradeLabel} · {prompt.bimester}º bimestre de {prompt.academicYear} · {draft.genre}
        {review ? ` · revisada pelo agente: ${VERDICT[review.verdict]}` : ''}
      </p>
    </div>
    {emittedSheets > 0 && <ScanPanel promptId={promptId} enabled expectedStudents={emittedSheets} submissions={submissions} />}
    {classPanel && <ClassResults promptId={promptId} panel={classPanel} hasCourse={Boolean(prompt.classroomCourseId)} demoCourse={prompt.classroomCourseId === 'demo-redacao'} />}
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
      <SheetPreview draft={draft} gradeLabel={gradeLabel} bimester={prompt.bimester} />
      <EssayEmissionPanel
        promptId={promptId}
        segment={prompt.segment}
        gradeYear={prompt.gradeYear}
        status={prompt.status}
        courseId={prompt.classroomCourseId}
        courseName={prompt.courseName}
        initialSheets={sheets.filter((sheet) => sheet.status !== 'anulada').map((sheet) => ({ id: sheet.id, studentName: sheet.studentNameSnapshot, status: sheet.status, submissionId: submissions.find((item) => item.sheetId === sheet.id)?.id ?? null }))}
      />
    </div>
  </div>
}
