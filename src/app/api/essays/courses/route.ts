import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth/auth'
import { currentUserByEmail, EssayStoreError, listEssayCourses } from '@/lib/essays/essayPromptStore'

// Turmas para vincular a uma proposta: Classroom quando há login Google; sem ele,
// as turmas da mesma série que o prova-tri já importou, Português primeiro.
export async function GET(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.email) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })
  const segment = req.nextUrl.searchParams.get('segment')
  const gradeYear = Number(req.nextUrl.searchParams.get('gradeYear'))
  const scope = (segment === 'anos-finais' || segment === 'ensino-medio') && Number.isInteger(gradeYear) ? { segment, gradeYear } as const : undefined
  try {
    const courses = await listEssayCourses(await currentUserByEmail(session.user.email), session.googleAccessToken, scope)
    return NextResponse.json({ courses, googleConnected: Boolean(session.googleAccessToken) })
  } catch (error) {
    if (error instanceof EssayStoreError) return NextResponse.json({ error: error.message }, { status: error.status })
    throw error
  }
}
