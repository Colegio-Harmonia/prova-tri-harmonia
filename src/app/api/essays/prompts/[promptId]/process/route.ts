import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth/auth'
import { enqueuePromptProcessing, promptProcessingStatus } from '@/lib/essays/essayProcessing'
import { currentUserByEmail } from '@/lib/essays/essayPromptStore'
import { essayErrorResponse } from '@/lib/essays/essayRouteErrors'

async function viewerAndId(props: { params: Promise<{ promptId: string }> }) {
  const session = await auth()
  if (!session?.user?.email) return { error: NextResponse.json({ error: 'Não autenticado' }, { status: 401 }) }
  const promptId = Number((await props.params).promptId)
  if (!Number.isInteger(promptId)) return { error: NextResponse.json({ error: 'ID inválido' }, { status: 400 }) }
  return { viewer: await currentUserByEmail(session.user.email), promptId }
}

// Andamento da turma: status de cada redação e da fila.
export async function GET(_req: NextRequest, props: { params: Promise<{ promptId: string }> }) {
  try {
    const context = await viewerAndId(props)
    if ('error' in context) return context.error
    return NextResponse.json({ submissions: await promptProcessingStatus(context.viewer, context.promptId) })
  } catch (error) {
    return essayErrorResponse(error)
  }
}

// "Processar turma": enfileira transcrição e análise de todas as redações ainda não analisadas.
export async function POST(_req: NextRequest, props: { params: Promise<{ promptId: string }> }) {
  try {
    const context = await viewerAndId(props)
    if ('error' in context) return context.error
    const result = await enqueuePromptProcessing(context.viewer, context.promptId)
    return NextResponse.json({ ...result, submissions: await promptProcessingStatus(context.viewer, context.promptId) })
  } catch (error) {
    return essayErrorResponse(error)
  }
}
