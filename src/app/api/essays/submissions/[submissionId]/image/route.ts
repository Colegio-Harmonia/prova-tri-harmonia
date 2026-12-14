import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth/auth'
import { currentUserByEmail } from '@/lib/essays/essayPromptStore'
import { essayErrorResponse } from '@/lib/essays/essayRouteErrors'
import { loadSubmissionContext, readSubmissionImage } from '@/lib/essays/essaySubmissionStore'

export const runtime = 'nodejs'

// Imagem da redação: só por esta rota, com a mesma permissão da proposta; nunca em link público.
export async function GET(_req: NextRequest, props: { params: Promise<{ submissionId: string }> }) {
  const session = await auth()
  if (!session?.user?.email) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })
  const submissionId = Number((await props.params).submissionId)
  if (!Number.isInteger(submissionId)) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })
  try {
    const { submission } = await loadSubmissionContext(await currentUserByEmail(session.user.email), submissionId)
    const bytes = await readSubmissionImage(submission.imageKey)
    return new NextResponse(new Uint8Array(bytes).buffer, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    return essayErrorResponse(error)
  }
}
