import { describe, expect, it } from 'vitest'
import { canApproveRecoveryAee } from './aeeApproval'

describe('Aprovação de provas adaptadas do AEE', () => {
  it.each([
    [28, 'professor', true],
    [42, 'professor', false],
    [42, 'coordenacao', true],
    [42, 'direcao', true],
    [42, 'desconhecido', false],
  ])('avalia a permissão da conta %i com cargo %s', (id, role, allowed) => {
    expect(canApproveRecoveryAee({ id, role })).toBe(allowed)
  })
})
