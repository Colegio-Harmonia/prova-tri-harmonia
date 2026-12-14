import CurriculumPreview from './CurriculumPreview'
import { auth } from '@/auth/auth'
import { db } from '@/db/client'
import { users } from '@/db/schema'
import { eq } from 'drizzle-orm'
import { isStaffSuperuser } from '@/lib/auth/roles'
import { getCurrentAcademicYear } from '@/lib/settings/academicYearSettings'

export default async function GerarPage() {
  const session = await auth()
  const currentUser = session?.user?.email
    ? await db.query.users.findFirst({ where: eq(users.email, session.user.email), columns: { id: true, name: true, email: true, role: true } })
    : null
  const isCoordinator = Boolean(currentUser && isStaffSuperuser(currentUser.role))
  const teacherOptions = currentUser && isCoordinator
    ? await db.query.users.findMany({ where: (table, { and, eq }) => and(eq(table.active, true), eq(table.role, 'professor')), columns: { id: true, name: true, email: true } })
    : []
  const currentYear = await getCurrentAcademicYear()
  return (
    <div>
      <h1 className="text-lg font-semibold">Gerar prova</h1>
      <p className="mt-1 text-sm text-content-secondary">
        Escolha segmento, ano e disciplinas. Depois, selecione a geração automática ou a criação manual com questões do banco.
      </p>
      <div className="mt-6">
        <CurriculumPreview
          coordinator={isCoordinator}
          currentYear={currentYear}
          teachers={teacherOptions}
          currentUser={currentUser ? { id: currentUser.id, name: currentUser.name, email: currentUser.email, role: currentUser.role } : null}
        />
      </div>
    </div>
  )
}
