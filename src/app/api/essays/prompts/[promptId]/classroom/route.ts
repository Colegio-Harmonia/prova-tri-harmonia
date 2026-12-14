import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth/auth'
import { isInsufficientScopeError, summarizeClassroomApiError } from '@/lib/classroom/classroomClient'
import { returnEssayGrades } from '@/lib/essays/essayClassroom'
import { currentUserByEmail, EssayStoreError } from '@/lib/essays/essayPromptStore'

// Lança no Classroom as notas das redações aprovadas. A tela pede confirmação antes:
// a nota fica visível para o aluno na hora.
export async function POST(req: NextRequest, props: { params: Promise<{ promptId: string }> }) {
  const session = await auth()
  if (!session?.user?.email) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })
  const promptId = Number((await props.params).promptId)
  if (!Number.isInteger(promptId)) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })
  if (session.googleError === 'RefreshAccessTokenError') return NextResponse.json({ error: 'Sua conexão com o Google expirou. Entre novamente com o Google.' }, { status: 401 })
  if (!session.googleAccessToken) return NextResponse.json({ error: 'Entre com sua conta Google (botão "Entrar com Google") para lançar as notas no Classroom.' }, { status: 401 })
  try {
    const body = await req.json().catch(() => ({})) as { includeFeedback?: unknown; submissionIds?: unknown }
    // Lote da tela: até 10 por requisição. Lote inválido é erro, nunca "a turma inteira".
    const validBatch = Array.isArray(body.submissionIds) && body.submissionIds.length > 0 && body.submissionIds.length <= 10 && body.submissionIds.every((id) => Number.isInteger(id) && id > 0)
    if (body.submissionIds !== undefined && !validBatch) return NextResponse.json({ error: 'Lote de redações inválido.' }, { status: 400 })
    const submissionIds = validBatch ? body.submissionIds as number[] : undefined
    const report = await returnEssayGrades(await currentUserByEmail(session.user.email), promptId, session.googleAccessToken, { includeFeedback: body.includeFeedback !== false, submissionIds })
    return NextResponse.json(report)
  } catch (error) {
    if (error instanceof EssayStoreError) return NextResponse.json({ error: error.message }, { status: error.status })
    if (isInsufficientScopeError(error)) return NextResponse.json({ error: 'Sua conta Google precisa autorizar o lançamento de notas de novo. Saia e entre com o Google outra vez.' }, { status: 401 })
    console.error('[essays/classroom] falha geral:', summarizeClassroomApiError(error))
    return NextResponse.json({ error: 'Não consegui lançar as notas no Google Classroom.' }, { status: 502 })
  }
}
