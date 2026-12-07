import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { authorizeRecoveryRead } from '@/lib/recovery/integrationAuth'
import { readRecoveryRounds } from '@/lib/recovery/recoveryRead'
import { recoveryErrorResponse } from '@/lib/recovery/routeHelpers'

// GET /api/integrations/recovery/rounds?anoLetivo=2026
// Consulta somente leitura dos lotes de recuperação de um ano, autenticada por
// chave de integração (sem sessão de navegador e sem marcar `impresso`).
export async function GET(request: NextRequest) {
  const auth = authorizeRecoveryRead(request)
  if ('error' in auth) return auth.error

  const anoLetivo = z.coerce.number().int().positive().safeParse(request.nextUrl.searchParams.get('anoLetivo'))
  if (!anoLetivo.success) {
    return NextResponse.json({ error: 'Parâmetro "anoLetivo" obrigatório (ex.: ?anoLetivo=2026).' }, { status: 400 })
  }

  try {
    return NextResponse.json(await readRecoveryRounds(anoLetivo.data))
  } catch (error) {
    return recoveryErrorResponse(error, 'consultar lotes de recuperação')
  }
}
