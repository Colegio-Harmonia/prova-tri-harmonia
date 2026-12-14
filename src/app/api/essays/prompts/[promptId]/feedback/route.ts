import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth/auth'
import { generateEssayFeedbackPdf } from '@/lib/essays/essayFeedbackPdf'
import { currentUserByEmail, getEssayPrompt } from '@/lib/essays/essayPromptStore'
import { essayErrorResponse } from '@/lib/essays/essayRouteErrors'
import { listPromptSubmissions, loadFeedbackInput } from '@/lib/essays/essaySubmissionStore'

export const runtime = 'nodejs'
export const maxDuration = 300

// Devolutivas da turma num PDF só, em ordem alfabética, apenas das correções aprovadas.
export async function GET(_req: NextRequest, props: { params: Promise<{ promptId: string }> }) {
  const session = await auth()
  if (!session?.user?.email) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })
  const promptId = Number((await props.params).promptId)
  if (!Number.isInteger(promptId)) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })
  try {
    const user = await currentUserByEmail(session.user.email)
    await getEssayPrompt(user, promptId)
    const approved = (await listPromptSubmissions(promptId)).filter((item) => item.status === 'aprovada')
    if (!approved.length) return NextResponse.json({ error: 'Nenhuma correção aprovada nesta proposta ainda.' }, { status: 409 })
    const inputs = []
    for (const item of approved) inputs.push(await loadFeedbackInput(user, item.id))
    const bytes = await generateEssayFeedbackPdf(inputs)
    return new NextResponse(new Uint8Array(bytes).buffer, { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="devolutivas-redacao-${promptId}.pdf"`, 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    return essayErrorResponse(error)
  }
}
