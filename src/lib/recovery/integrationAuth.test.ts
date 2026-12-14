import { beforeEach, describe, expect, it } from 'vitest'
import type { NextRequest } from 'next/server'
import {
  authorizeRecoveryRead,
  MIN_RECOVERY_READ_KEY_LENGTH,
  recoveryReadKeyMatches,
  RECOVERY_READ_INTEGRATION_KEY_ENV,
} from './integrationAuth'

const VALID_KEY = 'k'.repeat(64)

function requestWith(authorization: string | null): NextRequest {
  return { headers: { get: () => authorization } } as unknown as NextRequest
}

describe('authorizeRecoveryRead — porteiro das rotas de leitura', () => {
  beforeEach(() => {
    delete process.env[RECOVERY_READ_INTEGRATION_KEY_ENV]
  })

  it('recusa com 503 quando a chave não está configurada no servidor', () => {
    const result = authorizeRecoveryRead(requestWith(`Bearer ${VALID_KEY}`))
    expect('error' in result).toBe(true)
    if ('error' in result) expect(result.error.status).toBe(503)
  })

  it('recusa com 503 quando a chave configurada é curta demais (proteção contra chave fraca)', () => {
    process.env[RECOVERY_READ_INTEGRATION_KEY_ENV] = 'curta'
    const result = authorizeRecoveryRead(requestWith('Bearer curta'))
    expect('error' in result).toBe(true)
    if ('error' in result) expect(result.error.status).toBe(503)
  })

  it('recusa com 401 sem header Authorization', () => {
    process.env[RECOVERY_READ_INTEGRATION_KEY_ENV] = VALID_KEY
    const result = authorizeRecoveryRead(requestWith(null))
    expect('error' in result).toBe(true)
    if ('error' in result) expect(result.error.status).toBe(401)
  })

  it('recusa com 401 quando a chave apresentada difere da configurada', () => {
    process.env[RECOVERY_READ_INTEGRATION_KEY_ENV] = VALID_KEY
    const result = authorizeRecoveryRead(requestWith('Bearer outra-chave'))
    expect('error' in result).toBe(true)
    if ('error' in result) expect(result.error.status).toBe(401)
  })

  it('aceita a chave correta via Bearer', () => {
    process.env[RECOVERY_READ_INTEGRATION_KEY_ENV] = VALID_KEY
    expect(authorizeRecoveryRead(requestWith(`Bearer ${VALID_KEY}`))).toEqual({ ok: true })
  })

  it('aceita a chave correta ignorando diferenças de caixa no esquema "Bearer"', () => {
    process.env[RECOVERY_READ_INTEGRATION_KEY_ENV] = VALID_KEY
    expect(authorizeRecoveryRead(requestWith(`bearer ${VALID_KEY}`))).toEqual({ ok: true })
  })

  it('compara em tempo constante (hash antes de timingSafeEqual, sem vazar comprimento)', () => {
    process.env[RECOVERY_READ_INTEGRATION_KEY_ENV] = VALID_KEY
    expect(recoveryReadKeyMatches(null)).toBe(false)
    expect(recoveryReadKeyMatches('')).toBe(false)
    expect(recoveryReadKeyMatches(VALID_KEY)).toBe(true)
    expect(MIN_RECOVERY_READ_KEY_LENGTH).toBeGreaterThanOrEqual(32)
  })
})
