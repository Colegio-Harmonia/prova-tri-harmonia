import { isPublishedRecoveryExam } from '@/lib/recovery/publication'
import { canApproveRecoveryAee } from '@/lib/recovery/aeeApproval'
import Link from 'next/link'
import RecoveryPdfDownload from '../../../recuperacao/RecoveryPdfDownload'
import RecoveryAeeReview from '../../../recuperacao/[roundId]/RecoveryAeeReview'
import { getRound, RecoveryError } from '@/lib/recovery/recoveryService'
import { eq } from 'drizzle-orm'
import { auth } from '@/auth/auth'
import { db } from '@/db/client'
import { recoveryStudents, users } from '@/db/schema'
import { notFound, redirect } from 'next/navigation'
import { authorizeExamAccess } from '@/lib/exams/authorizeExamAccess'
import type { ExamGenerationResult } from '@/lib/gemini/examSchema'
import ExamPlanCoverageNotice from './ExamPlanCoverageNotice'
import { ReviewAdaptationLink, ReviewExamDocuments, ReviewExamSummary } from './ReviewExamOverview'
import RevisarExam from './RevisarExam'

export default async function RevisarPage(props: { params: Promise<{ examId: string }> }) {
  const params = await props.params;
  const session = await auth()
  let recoveryRoundId: number | undefined
  let individualPdf: React.ReactNode
  if (session?.user?.email && Number.isSafeInteger(Number(params.examId))) {
    const access = await authorizeExamAccess(Number(params.examId), session.user.email)
    if (!('error' in access) && access.exam.examKind === 'recuperacao') {
      const student = await db.query.recoveryStudents.findFirst({
        where: eq(recoveryStudents.examId, access.exam.id),
        columns: { id: true, roundId: true, studentName: true, aeeAdaptation: true },
      })
      recoveryRoundId = student?.roundId
      const round = student && access.currentUser.active && (student.aeeAdaptation || access.exam.gabaritoDocId)
        ? await getRound(student.roundId, access.currentUser).catch(error => {
          if (error instanceof RecoveryError && (error.status === 403 || error.status === 404)) return null
          throw error
        })
        : null
      if (round && !access.exam.archivedAt && access.exam.gabaritoDocId && isPublishedRecoveryExam(access.exam, round)) {
        individualPdf = <RecoveryPdfDownload roundId={round.id} doc="prova" examId={access.exam.id} />
      }
      if (student?.aeeAdaptation) {
        if (!round) notFound()
        const { exam } = access
        const published = !exam.archivedAt && isPublishedRecoveryExam(exam, round)
        const objectiveCount = student.aeeAdaptation.items.filter(({ question }) => question.type === 'objetiva').length
        const assignee = exam.assignedTo == null ? null : await db.query.users.findFirst({
          where: eq(users.id, exam.assignedTo), columns: { name: true },
        })
        return <div className="space-y-6">
          <Link className="text-sm font-semibold text-harmonia-green underline" href={`/recuperacao/${round.id}`}>Voltar ao lote de recuperação</Link>
          <ReviewExamSummary exam={exam} objectiveCount={objectiveCount}
            discursiveCount={student.aeeAdaptation.items.length - objectiveCount} assigneeName={assignee?.name} />
          <div className="flex flex-wrap items-start gap-2">
            {individualPdf}
            {exam.printedAt && !exam.archivedAt && <Link
              className="inline-flex min-h-10 items-center rounded border border-harmonia-green px-4 text-sm font-medium text-harmonia-green"
              href={`/gerar/${exam.id}/corrigir`}>Corrigir provas dos alunos</Link>}
            {published && <ReviewAdaptationLink exam={exam} />}
          </div>
          {published && <ReviewExamDocuments exam={exam} />}
          <RecoveryAeeReview examId={access.exam.id} studentName={student.studentName} canApprove={canApproveRecoveryAee(access.currentUser)} editable={round.status === 'aberto' && !isPublishedRecoveryExam(access.exam, round)}
            endpoint={`/api/recovery/${round.id}/students/${student.id}/aee?examId=${access.exam.id}`} />
        </div>
      }
    }
    if (!('error' in access) && access.exam.status === 'rascunho' && (access.exam.generationPayload as ExamGenerationResult).metadata.creationMode === 'manual') redirect(`/gerar/manual/${params.examId}`)
  }
  const currentUser = session?.user?.email
    ? await db.query.users.findFirst({ where: eq(users.email, session.user.email), columns: { id: true } })
    : null

  return (
    <>
      {individualPdf}
      <ExamPlanCoverageNotice examId={Number(params.examId)} userEmail={session?.user?.email} />
      <RevisarExam
        examId={Number(params.examId)}
        currentUserRole={session?.user?.role ?? 'professor'}
        currentUserId={currentUser?.id ?? null}
        recoveryRoundId={recoveryRoundId}
      />
    </>
  )
}
