import { eq } from 'drizzle-orm'
import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth/auth'
import { db } from '@/db/client'
import { users } from '@/db/schema'
import { loadStudentHistory } from '@/lib/students/studentHistory'

// Aba "Histórico" do relatório do aluno: todas as avaliações de todos os anos
// letivos, inclusive de provas arquivadas. Só leitura. Os filtros do
// Desempenho (ano, turma, bimestre) não se aplicam: é a vida escolar inteira.
// O escopo de acesso continua o de sempre (professor vê só o que é dele).
export async function GET(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.email) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
  const currentUser = await db.query.users.findFirst({ where: eq(users.email, session.user.email), columns: { id: true, role: true } })
  if (!currentUser) return NextResponse.json({ error: 'Usuário não encontrado.' }, { status: 401 })

  const params = req.nextUrl.searchParams
  const classroomStudentId = params.get('studentId')?.trim()
  const studentName = params.get('student')?.trim()
  if (!classroomStudentId && !studentName) return NextResponse.json({ error: 'Informe o aluno.' }, { status: 400 })

  const history = await loadStudentHistory(currentUser, { classroomStudentId, studentName })
  return NextResponse.json(history)
}
