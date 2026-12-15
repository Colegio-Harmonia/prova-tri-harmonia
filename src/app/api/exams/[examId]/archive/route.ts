import { NextRequest, NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { auth } from '@/auth/auth'
import { db } from '@/db/client'
import { generatedExams } from '@/db/schema'
import { authorizeExamAccess } from '@/lib/exams/authorizeExamAccess'

async function resolveArchiveAccess(params: Promise<{ examId: string }>) {
  const session = await auth()
  if (!session?.user?.email) return { error: NextResponse.json({ error: 'Não autenticado' }, { status: 401 }) } as const

  const { examId: rawExamId } = await params
  const examId = Number(rawExamId)
  if (!Number.isFinite(examId)) return { error: NextResponse.json({ error: 'ID inválido' }, { status: 400 }) } as const

  const access = await authorizeExamAccess(examId, session.user.email)
  if ('error' in access) return { error: access.error } as const
  return { examId, currentUser: access.currentUser, exam: access.exam } as const
}

// Quando uma prova de recuperação é substituída, a anterior é arquivada pela
// própria recuperação. Restaurá-la deixaria duas versões ativas para o aluno.
const RECOVERY_RESTORE_BLOCKED_MESSAGE = 'Prova de recuperação arquivada fica só para consulta. Para trocar a prova de um aluno, use a tela da recuperação.'

/** Arquiva a prova para todos os usuários que têm acesso a ela. Os resultados dos alunos continuam nos relatórios. */
export async function POST(_req: NextRequest, props: { params: Promise<{ examId: string }> }) {
  const access = await resolveArchiveAccess(props.params)
  if ('error' in access) return access.error

  await db.update(generatedExams).set({ archivedAt: new Date(), archivedBy: access.currentUser.id, archiveReason: 'manual' }).where(eq(generatedExams.id, access.examId))

  return NextResponse.json({ ok: true, archived: true })
}

/** Restaura a prova para todos os usuários que têm acesso a ela. */
export async function DELETE(_req: NextRequest, props: { params: Promise<{ examId: string }> }) {
  const access = await resolveArchiveAccess(props.params)
  if ('error' in access) return access.error
  if (access.exam.examKind === 'recuperacao') return NextResponse.json({ error: RECOVERY_RESTORE_BLOCKED_MESSAGE }, { status: 409 })

  await db.update(generatedExams).set({ archivedAt: null, archivedBy: null, archiveReason: null }).where(eq(generatedExams.id, access.examId))

  return NextResponse.json({ ok: true, archived: false })
}
