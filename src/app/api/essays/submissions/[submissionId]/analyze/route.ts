import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth/auth'
import { analyzeSubmission } from '@/lib/essays/essayProcessing'
import { currentUserByEmail } from '@/lib/essays/essayPromptStore'
import { essayErrorResponse } from '@/lib/essays/essayRouteErrors'

export const runtime = 'nodejs'
export const maxDuration = 180

// A IA sugere marcas e níveis sobre a transcrição. Nada é nota até o professor aprovar.
export async function POST(_req: NextRequest, props: { params: Promise<{ submissionId: string }> }) {
  const session = await auth()
  if (!session?.user?.email) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })
  const submissionId = Number((await props.params).submissionId)
  if (!Number.isInteger(submissionId)) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })
  try {
    return NextResponse.json(await analyzeSubmission(await currentUserByEmail(session.user.email), submissionId))
  } catch (error) {
    return essayErrorResponse(error, 'A análise da IA não passou na validação. Tente analisar de novo.')
  }
}
