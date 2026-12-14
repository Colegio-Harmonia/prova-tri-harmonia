import { NextResponse } from 'next/server'
import { loadRecoveryDashboard } from '@/lib/recovery/recoveryDashboard'
import { recoveryErrorResponse, recoveryViewer } from '@/lib/recovery/routeHelpers'

// Painel da recuperação: números do colégio inteiro para professor,
// coordenação e direção (sem nome de aluno). Filtros são aplicados no navegador.
export async function GET() {
  const access = await recoveryViewer()
  if ('error' in access) return access.error
  try {
    return NextResponse.json(await loadRecoveryDashboard(), { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    return recoveryErrorResponse(error, 'montar painel')
  }
}
