import { NextRequest, NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { auth } from '@/auth/auth'
import { db } from '@/db/client'
import { users } from '@/db/schema'
import { isStaffSuperuser } from '@/lib/auth/roles'
import { allowedCurrentAcademicYears, currentAcademicYearSchema } from '@/lib/settings/academicYear'
import { readCurrentAcademicYear, saveCurrentAcademicYear } from '@/lib/settings/academicYearSettings'

// Só Coordenação e Direção definem o ano letivo vigente.
async function requireAdmin() {
  const session = await auth()
  if (!session?.user?.email) return null
  const user = await db.query.users.findFirst({ where: eq(users.email, session.user.email) })
  return user?.active && isStaffSuperuser(user.role) ? user : null
}

export async function GET() {
  if (!await requireAdmin()) return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 })
  const current = await readCurrentAcademicYear()
  return NextResponse.json({ ...current, allowedYears: allowedCurrentAcademicYears() }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function PUT(req: NextRequest) {
  const admin = await requireAdmin()
  if (!admin) return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 })
  const parsed = z.object({ year: currentAcademicYearSchema() }).safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Ano inválido.' }, { status: 400 })
  const year = await saveCurrentAcademicYear(parsed.data.year, admin.id)
  return NextResponse.json({ year, configured: true, allowedYears: allowedCurrentAcademicYears() })
}
