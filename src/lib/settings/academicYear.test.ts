import { describe, expect, it } from 'vitest'
import { allowedCurrentAcademicYears, clockAcademicYear, currentAcademicYearSchema } from './academicYear'

describe('ano letivo: regras puras', () => {
  it('o ano do calendário é o de Brasília, não o do servidor em UTC', () => {
    // 31/12/2026 às 22h em Brasília já é 01/01/2027 em UTC.
    const newYearsEve = new Date('2027-01-01T01:00:00Z')
    expect(clockAcademicYear(newYearsEve)).toBe(2026)
    expect(clockAcademicYear(new Date('2027-01-01T03:00:00Z'))).toBe(2027)
  })

  it('aceita como vigente só o ano do calendário, o anterior e o próximo', () => {
    const january = new Date('2027-01-10T12:00:00-03:00')
    expect(allowedCurrentAcademicYears(january)).toEqual([2026, 2027, 2028])
    const schema = currentAcademicYearSchema(january)
    expect(schema.safeParse(2026).success).toBe(true)
    expect(schema.safeParse(2025).success).toBe(false)
    expect(schema.safeParse(2026.5).success).toBe(false)
    expect(schema.safeParse(2062).error?.issues[0]?.message).toBe('O ano letivo vigente precisa ser 2026, 2027 ou 2028.')
  })
})
