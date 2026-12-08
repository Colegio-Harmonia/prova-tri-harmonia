import Link from 'next/link'
import { listAssignedRecoveryCorrections } from '@/lib/corrections/authorize'
import { eq } from 'drizzle-orm'
import { auth } from '@/auth/auth'
import { db } from '@/db/client'
import { users } from '@/db/schema'
import { isStaffSuperuser } from '@/lib/auth/roles'
import RecuperacaoHome from './RecuperacaoHome'

export default async function RecuperacaoPage() {
  const session = await auth()
  const currentUser = session?.user?.email
    ? await db.query.users.findFirst({ where: eq(users.email, session.user.email), columns: { id: true, role: true } })
    : null
  const corrections = currentUser?.role === 'professor' ? await listAssignedRecoveryCorrections(currentUser.id) : []
  return (
    <div>
      <h1 className="text-lg font-semibold text-content-primary">Recuperação</h1>
      <p className="mt-1 text-sm text-content-secondary">
        Provas individuais com as habilidades em que cada aluno ficou abaixo de 60%. Abra um lote pela página da turma, marque os alunos, revise e envie para a coordenação. Depois de aprovado, o lote entra na fila de impressão da sala.
      </p>
      {corrections.length > 0 && (
        <details className="mt-6 rounded-md border border-border p-4">
          <summary className="cursor-pointer font-medium">Corrigir provas das minhas turmas</summary>
          <ul className="mt-3 divide-y divide-border">
            {corrections.map(({ examId, studentName, classLabel, subject }) => (
              <li key={examId} className="py-2">
                <Link className="text-harmonia-green hover:underline" href={`/gerar/${examId}/corrigir`}>
                  {studentName} · {classLabel} · {subject}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="mt-6"><RecuperacaoHome isSuperuser={isStaffSuperuser(currentUser?.role ?? '')} /></div>
    </div>
  )
}
