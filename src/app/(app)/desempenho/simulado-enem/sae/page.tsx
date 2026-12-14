import { redirect } from 'next/navigation'
import { auth } from '@/auth/auth'
import { isStaffSuperuser } from '@/lib/auth/roles'
import { getCurrentAcademicYear } from '@/lib/settings/academicYearSettings'
import EnemSaeImport from '../enem-sae-import'

export default async function EnemSaePage() {
  const session = await auth()
  if (!isStaffSuperuser(session?.user?.role ?? '')) redirect('/desempenho')

  return <EnemSaeImport academicYear={await getCurrentAcademicYear()} />
}
