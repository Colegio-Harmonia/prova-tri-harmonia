import { NextRequest, NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { auth } from '@/auth/auth'
import { db } from '@/db/client'
import { users } from '@/db/schema'
import { isDirection } from '@/lib/auth/roles'
import { AcademicYearArchiveError, assertAcademicYear } from '@/lib/exams/academicYearArchive'
import { academicYearClosingState, closeAcademicYear, closingConfirmationText, reopenAcademicYear } from '@/lib/exams/academicYearClosing'
import { archiveYearRecovery, recoveryArchiveConfirmationText, restoreYearRecovery, sameConfirmation } from '@/lib/exams/recoveryYearArchive'

// Encerrar e reabrir o ano letivo, e arquivar a recuperação de um ano já
// encerrado: só a Direção. Cada ação é uma transação; os resultados dos alunos
// não mudam.

async function requireDirection(): Promise<{ id: number } | NextResponse> {
  const session = await auth()
  if (!session?.user?.email) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
  const currentUser = await db.query.users.findFirst({ where: eq(users.email, session.user.email), columns: { id: true, role: true, active: true } })
  if (!currentUser || !currentUser.active || !isDirection(currentUser.role)) {
    return NextResponse.json({ error: 'Só a Direção pode encerrar ou reabrir o ano letivo e arquivar a recuperação.' }, { status: 403 })
  }
  return { id: currentUser.id }
}

function failure(error: unknown, message = 'Não foi possível concluir. Nada foi alterado.') {
  if (error instanceof AcademicYearArchiveError) return NextResponse.json({ error: error.message }, { status: error.status })
  console.error('[academic-year-closing] falha:', error)
  return NextResponse.json({ error: message }, { status: 500 })
}

/** Prévia do encerramento do ano vigente e se há um ano para reabrir. */
export async function GET() {
  const actor = await requireDirection()
  if (actor instanceof NextResponse) return actor
  try {
    return NextResponse.json(await academicYearClosingState(), { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    return failure(error, 'Não foi possível carregar a prévia do encerramento.')
  }
}

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('encerrar'), academicYear: z.number().int(), confirmation: z.string() }),
  z.object({ action: z.literal('reabrir'), academicYear: z.number().int() }),
  z.object({ action: z.literal('arquivar_recuperacao'), academicYear: z.number().int(), confirmation: z.string() }),
  z.object({ action: z.literal('desarquivar_recuperacao'), academicYear: z.number().int() }),
])

export async function POST(req: NextRequest) {
  const actor = await requireDirection()
  if (actor instanceof NextResponse) return actor
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Parâmetros inválidos.' }, { status: 400 })
  try {
    const academicYear = assertAcademicYear(parsed.data.academicYear)
    if (parsed.data.action === 'reabrir') return NextResponse.json({ ok: true, result: await reopenAcademicYear(academicYear, actor.id) })
    if (parsed.data.action === 'desarquivar_recuperacao') return NextResponse.json({ ok: true, result: await restoreYearRecovery(academicYear, actor.id) })
    if (parsed.data.action === 'arquivar_recuperacao') {
      const expected = recoveryArchiveConfirmationText(academicYear)
      if (!sameConfirmation(parsed.data.confirmation, expected)) return NextResponse.json({ error: `Digite ${expected} para confirmar.` }, { status: 400 })
      return NextResponse.json({ ok: true, result: await archiveYearRecovery(academicYear, actor.id) })
    }
    if (parsed.data.confirmation.trim().toUpperCase() !== closingConfirmationText(academicYear)) {
      return NextResponse.json({ error: `Digite ${closingConfirmationText(academicYear)} para confirmar.` }, { status: 400 })
    }
    return NextResponse.json({ ok: true, result: await closeAcademicYear(academicYear, actor.id) })
  } catch (error) {
    return failure(error)
  }
}
