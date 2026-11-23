import { NextRequest, NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { auth } from '@/auth/auth'
import { db } from '@/db/client'
import { essaySubmissions } from '@/db/schema'
import { currentUserByEmail, EssayStoreError } from '@/lib/essays/essayPromptStore'
import { essayErrorResponse } from '@/lib/essays/essayRouteErrors'
import { loadSubmissionContext, readSubmissionImage } from '@/lib/essays/essaySubmissionStore'
import { transcribeEssay } from '@/lib/essays/essayTranscription'

export const runtime = 'nodejs'
export const maxDuration = 180

// Transcreve a redação com a IA de leitura. Apaga análise anterior: ela dependia do texto antigo.
export async function POST(_req: NextRequest, props: { params: Promise<{ submissionId: string }> }) {
  const session = await auth()
  if (!session?.user?.email) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })
  const submissionId = Number((await props.params).submissionId)
  if (!Number.isInteger(submissionId)) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })
  try {
    const { submission, draft } = await loadSubmissionContext(await currentUserByEmail(session.user.email), submissionId)
    if (submission.status === 'aprovada') throw new EssayStoreError(409, 'A correção já foi aprovada.')
    const transcription = await transcribeEssay(await readSubmissionImage(submission.imageKey), draft.lines)
    await db.update(essaySubmissions).set({ transcription, analysis: null, teacherReview: null, status: 'transcrita', updatedAt: new Date() }).where(eq(essaySubmissions.id, submissionId))
    return NextResponse.json({ transcription })
  } catch (error) {
    return essayErrorResponse(error)
  }
}
