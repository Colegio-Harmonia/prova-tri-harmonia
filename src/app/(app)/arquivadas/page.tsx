import { eq } from 'drizzle-orm'
import { auth } from '@/auth/auth'
import { db } from '@/db/client'
import { users } from '@/db/schema'
import { isStaffSuperuser } from '@/lib/auth/roles'
import { getCurrentAcademicYear } from '@/lib/settings/academicYearSettings'
import ArchivedCollections from './ArchivedCollections'
import AcademicYearArchivePanel from './AcademicYearArchivePanel'

export default async function ArquivadasPage() {
  const session = await auth()
  const currentUser = session?.user?.email
    ? await db.query.users.findFirst({ where: eq(users.email, session.user.email), columns: { id: true, role: true } })
    : null
  const isSuperuser = isStaffSuperuser(currentUser?.role ?? '')
  // Sugere o último ano encerrado: o vigente ainda está em uso.
  const lastClosedYear = (await getCurrentAcademicYear()) - 1
  return <div>
    <h1 className="text-lg font-semibold">Arquivadas</h1>
    <p className="mt-1 text-sm text-neutral-500">Arquivo compartilhado: provas, atividades, reforços e recuperações arquivadas ficam ocultas tanto para o professor quanto para a secretaria. Os resultados dos alunos não são arquivados: continuam nos relatórios e no histórico do aluno.</p>
    {isSuperuser && <div className="mt-6"><AcademicYearArchivePanel defaultYear={lastClosedYear} /></div>}
    <div className="mt-6"><ArchivedCollections currentUserId={currentUser?.id ?? null} isCoordenacao={isSuperuser} /></div>
  </div>
}
