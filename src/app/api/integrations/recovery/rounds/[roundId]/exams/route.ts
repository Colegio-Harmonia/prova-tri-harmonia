import { NextRequest, NextResponse } from 'next/server'
import { authorizeRecoveryRead } from '@/lib/recovery/integrationAuth'
import { readRecoveryRoundExams } from '@/lib/recovery/recoveryRead'
import { parseId, recoveryErrorResponse } from '@/lib/recovery/routeHelpers'

// GET /api/integrations/recovery/rounds/[roundId]/exams
// Consulta somente leitura das provas de um lote (aluno, status, presença e
// nota 0–10 quando revisada), autenticada por chave de integração.
export async function GET(request: NextRequest, { params }: { params: Promise<{ roundId: string }> }) {
  const auth = authorizeRecoveryRead(request)
  if ('error' in auth) return auth.error

  try {
    const roundId = parseId((await params).roundId)
    return NextResponse.json(await readRecoveryRoundExams(roundId))
  } catch (error) {
    return recoveryErrorResponse(error, 'consultar provas do lote de recuperação')
  }
}
