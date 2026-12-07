import { createHash, timingSafeEqual } from 'crypto'
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

// Chave de integração SOMENTE LEITURA das rotas de consulta da recuperação
// (issue #54). É separada do token da rota emissora
// (`HARMOHUB_RECOVERY_AEE_TOKEN`) e revogável por rotação: basta trocar o
// valor da variável de ambiente e reiniciar o serviço — não exige sessão de
// navegador e não grava nada no banco.
export const RECOVERY_READ_INTEGRATION_KEY_ENV = 'RECOVERY_READ_INTEGRATION_KEY'
export const MIN_RECOVERY_READ_KEY_LENGTH = 32

function sha256(value: string): Buffer {
  return createHash('sha256').update(value).digest()
}

/** Comparação em tempo constante: não vaza comprimento nem prefixo da chave. */
export function recoveryReadKeyMatches(presented: string | null): boolean {
  const configured = process.env[RECOVERY_READ_INTEGRATION_KEY_ENV]
  if (!configured || configured.length < MIN_RECOVERY_READ_KEY_LENGTH) return false
  if (!presented) return false
  const expected = sha256(configured)
  const actual = sha256(presented)
  return timingSafeEqual(expected, actual)
}

export type RecoveryReadAuth = { error: NextResponse } | { ok: true }

/** Porteiro das rotas de leitura: `Authorization: Bearer <chave>`. */
export function authorizeRecoveryRead(request: NextRequest): RecoveryReadAuth {
  const configured = process.env[RECOVERY_READ_INTEGRATION_KEY_ENV]
  if (!configured || configured.length < MIN_RECOVERY_READ_KEY_LENGTH) {
    return {
      error: NextResponse.json(
        { error: 'Chave de integração de leitura não configurada no servidor (RECOVERY_READ_INTEGRATION_KEY).' },
        { status: 503 },
      ),
    }
  }
  const authorization = request.headers.get('authorization') ?? ''
  const bearer = /^Bearer\s+(.+)$/i.exec(authorization.trim())?.[1] ?? null
  if (!recoveryReadKeyMatches(bearer)) {
    return { error: NextResponse.json({ error: 'Chave de integração inválida.' }, { status: 401 }) }
  }
  return { ok: true }
}
