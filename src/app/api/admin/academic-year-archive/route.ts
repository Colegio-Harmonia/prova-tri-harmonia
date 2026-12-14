import { NextRequest, NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { auth } from '@/auth/auth'
import { db } from '@/db/client'
import { users } from '@/db/schema'
import { isStaffSuperuser } from '@/lib/auth/roles'
import {
  AcademicYearArchiveError,
  academicYearArchiveOverview,
  archiveAcademicYear,
  archiveConfirmationText,
  assertAcademicYear,
  planAcademicYearArchive,
  restoreAcademicYear,
  type AcademicYearArchivePlan,
  yearArchiveBlockedReason,
} from '@/lib/exams/academicYearArchive'
import { getCurrentAcademicYear } from '@/lib/settings/academicYearSettings'

// Arquivamento em lote de um ano letivo. Só Coordenação/Direção. Arquiva as
// provas; os resultados (correções, notas TRI, histórico) continuam ativos.

/** Quem age (Coordenação/Direção ativa) ou a resposta de recusa. */
async function requireSuperuser(): Promise<{ id: number } | NextResponse> {
  const session = await auth()
  if (!session?.user?.email) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
  const currentUser = await db.query.users.findFirst({ where: eq(users.email, session.user.email), columns: { id: true, role: true, active: true } })
  if (!currentUser || !currentUser.active || !isStaffSuperuser(currentUser.role)) {
    return NextResponse.json({ error: 'Só a Coordenação ou a Direção pode arquivar um ano letivo.' }, { status: 403 })
  }
  return { id: currentUser.id }
}

function summary(plan: AcademicYearArchivePlan, currentAcademicYear: number) {
  return {
    blockedReason: yearArchiveBlockedReason(plan.academicYear, currentAcademicYear),
    academicYear: plan.academicYear,
    toArchive: plan.toArchive.length,
    kept: { inCorrection: plan.kept.inCorrection.length, activeRecovery: plan.kept.activeRecovery.length },
    alreadyArchived: plan.alreadyArchived,
    byKind: plan.byKind,
    byStatus: plan.byStatus,
    preservedResults: plan.preservedResults,
    confirmationText: archiveConfirmationText(plan.academicYear),
  }
}

function failure(error: unknown) {
  if (error instanceof AcademicYearArchiveError) return NextResponse.json({ error: error.message }, { status: error.status })
  console.error('[academic-year-archive] falha:', error)
  return NextResponse.json({ error: 'Não foi possível concluir o arquivamento do ano letivo.' }, { status: 500 })
}

/** Sem parâmetro: situação por ano. Com ?academicYear=: prévia do lote. */
export async function GET(req: NextRequest) {
  const actor = await requireSuperuser()
  if (actor instanceof NextResponse) return actor
  try {
    const [years, currentAcademicYear] = await Promise.all([academicYearArchiveOverview(), getCurrentAcademicYear()])
    const rawYear = req.nextUrl.searchParams.get('academicYear')
    if (!rawYear) return NextResponse.json({ years, currentAcademicYear })
    const plan = await planAcademicYearArchive(assertAcademicYear(rawYear))
    return NextResponse.json({ years, currentAcademicYear, preview: summary(plan, currentAcademicYear) })
  } catch (error) {
    return failure(error)
  }
}

const archiveSchema = z.object({ academicYear: z.number().int(), confirmation: z.string() })

export async function POST(req: NextRequest) {
  const actor = await requireSuperuser()
  if (actor instanceof NextResponse) return actor
  const parsed = archiveSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Parâmetros inválidos.' }, { status: 400 })
  try {
    const academicYear = assertAcademicYear(parsed.data.academicYear)
    if (parsed.data.confirmation.trim().toUpperCase() !== archiveConfirmationText(academicYear)) {
      return NextResponse.json({ error: `Digite ${archiveConfirmationText(academicYear)} para confirmar.` }, { status: 400 })
    }
    const plan = await archiveAcademicYear(academicYear, actor.id)
    return NextResponse.json({ ok: true, result: summary(plan, await getCurrentAcademicYear()) })
  } catch (error) {
    return failure(error)
  }
}

const restoreSchema = z.object({ academicYear: z.number().int() })

export async function DELETE(req: NextRequest) {
  const actor = await requireSuperuser()
  if (actor instanceof NextResponse) return actor
  const parsed = restoreSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Parâmetros inválidos.' }, { status: 400 })
  try {
    const result = await restoreAcademicYear(assertAcademicYear(parsed.data.academicYear), actor.id)
    return NextResponse.json({ ok: true, result })
  } catch (error) {
    return failure(error)
  }
}
