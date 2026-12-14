import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/auth/auth'
import { currentUserByEmail, EssayStoreError, getEssayPrompt, listEssaySheets, loadEssayRoster, snapshotEssaySheets } from '@/lib/essays/essayPromptStore'

const bodySchema = z.object({ courseId: z.string().min(1).max(64), courseName: z.string().min(1).max(200) })

// Vincula a turma e congela os alunos: uma folha por aluno, sem duplicar quem já tem.
export async function POST(req: NextRequest, props: { params: Promise<{ promptId: string }> }) {
  const session = await auth()
  if (!session?.user?.email) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })
  const promptId = Number((await props.params).promptId)
  if (!Number.isInteger(promptId)) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Escolha uma turma.' }, { status: 400 })
  try {
    const user = await currentUserByEmail(session.user.email)
    await getEssayPrompt(user, promptId)
    const roster = await loadEssayRoster(user, parsed.data.courseId, session.googleAccessToken)
    const result = await snapshotEssaySheets(user, promptId, { id: parsed.data.courseId, name: parsed.data.courseName }, roster)
    const sheets = await listEssaySheets(promptId)
    return NextResponse.json({ ...result, sheets: sheets.map(({ id, studentNameSnapshot, status }) => ({ id, studentName: studentNameSnapshot, status })) })
  } catch (error) {
    if (error instanceof EssayStoreError) return NextResponse.json({ error: error.message }, { status: error.status })
    throw error
  }
}
