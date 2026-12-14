import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth/auth'
import { generateEssayFeedbackPdf } from '@/lib/essays/essayFeedbackPdf'
import { currentUserByEmail } from '@/lib/essays/essayPromptStore'
import { essayErrorResponse } from '@/lib/essays/essayRouteErrors'
import { loadFeedbackInput } from '@/lib/essays/essaySubmissionStore'

export const runtime = 'nodejs'

// Devolutiva de um aluno: folha com as marcas aprovadas e a página de comentários.
export async function GET(_req: NextRequest, props: { params: Promise<{ submissionId: string }> }) {
  const session = await auth()
  if (!session?.user?.email) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })
  const submissionId = Number((await props.params).submissionId)
  if (!Number.isInteger(submissionId)) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })
  try {
    const input = await loadFeedbackInput(await currentUserByEmail(session.user.email), submissionId)
    const bytes = await generateEssayFeedbackPdf([input])
    return new NextResponse(new Uint8Array(bytes).buffer, { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="devolutiva-redacao-${submissionId}.pdf"`, 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    return essayErrorResponse(error)
  }
}
