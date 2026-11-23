import { NextRequest, NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { auth } from '@/auth/auth'
import { db } from '@/db/client'
import { essaySubmissions } from '@/db/schema'
import { analyzeEssay } from '@/lib/essays/essayAnalysis'
import { emptyTeacherReview } from '@/lib/essays/essayGrading'
import { currentUserByEmail, EssayStoreError } from '@/lib/essays/essayPromptStore'
import { essayErrorResponse } from '@/lib/essays/essayRouteErrors'
import { loadSubmissionContext, type StoredAnalysis } from '@/lib/essays/essaySubmissionStore'

export const runtime = 'nodejs'
export const maxDuration = 180

// A IA sugere marcas e níveis sobre a transcrição. Nada é nota até o professor aprovar.
export async function POST(_req: NextRequest, props: { params: Promise<{ submissionId: string }> }) {
  const session = await auth()
  if (!session?.user?.email) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })
  const submissionId = Number((await props.params).submissionId)
  if (!Number.isInteger(submissionId)) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })
  try {
    const { submission, transcription, rubric, draft, gradeLabel } = await loadSubmissionContext(await currentUserByEmail(session.user.email), submissionId)
    if (submission.status === 'aprovada') throw new EssayStoreError(409, 'A correção já foi aprovada.')
    if (!transcription) throw new EssayStoreError(409, 'Transcreva a redação antes de analisar.')
    const analysis: StoredAnalysis = { ...(await analyzeEssay({ rubric, draft, gradeLabel, transcription })), rubric }
    const teacherReview = emptyTeacherReview(analysis)
    await db.update(essaySubmissions).set({ analysis, teacherReview, status: 'analisada', updatedAt: new Date() }).where(eq(essaySubmissions.id, submissionId))
    return NextResponse.json({ analysis, teacherReview })
  } catch (error) {
    return essayErrorResponse(error, 'A análise da IA não passou na validação. Tente analisar de novo.')
  }
}
