import { redirect } from 'next/navigation'
import { auth } from '@/auth/auth'
import { isDirection, isStaffSuperuser } from '@/lib/auth/roles'
import { allowedCurrentAcademicYears } from '@/lib/settings/academicYear'
import { readCurrentAcademicYear } from '@/lib/settings/academicYearSettings'
import AcademicYearClosingCard from './AcademicYearClosingCard'
import AcervoSettingsForm from './AcervoSettingsForm'
import CurrentAcademicYearForm from './CurrentAcademicYearForm'

export const dynamic = 'force-dynamic'

export default async function SettingsPage() {
  const session = await auth()
  if (!isStaffSuperuser(session?.user?.role ?? '')) redirect('/dashboard')
  const current = await readCurrentAcademicYear()
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-content-primary">Configurações</h1>
        <p className="mt-2 text-sm text-content-secondary">Gerencie o ano letivo e as conexões do Prova-TRI.</p>
      </div>
      {/* A chave remonta o formulário quando o encerramento troca o ano vigente. */}
      <CurrentAcademicYearForm key={`${current.year}-${current.configured}`} initialYear={current.year} configured={current.configured} allowedYears={allowedCurrentAcademicYears()} />
      {isDirection(session?.user?.role ?? '') && <AcademicYearClosingCard />}
      <AcervoSettingsForm />
    </div>
  )
}
