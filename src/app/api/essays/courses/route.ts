import { NextResponse } from 'next/server'
import { auth } from '@/auth/auth'
import { listEssayCourses } from '@/lib/essays/essayPromptStore'

// Turmas para vincular a uma proposta: Classroom quando há login Google, senão as já importadas.
export async function GET() {
  const session = await auth()
  if (!session?.user?.email) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })
  const courses = await listEssayCourses(session.googleAccessToken)
  return NextResponse.json({ courses, googleConnected: Boolean(session.googleAccessToken) })
}
