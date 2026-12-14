// Ano letivo vigente: regras puras, sem banco (as telas também usam).
//
// Regra do usuário: o ano vigente é o que a coordenação define. 2026 vale até
// a coordenação encerrar 2026, mesmo depois da virada do calendário. O ano do
// relógio só vale enquanto ninguém salvou a configuração.

import { z } from 'zod'

export const SCHOOL_TIME_ZONE = 'America/Sao_Paulo'

/** Ano do calendário no horário do colégio (o servidor roda em UTC). */
export function clockAcademicYear(now: Date = new Date()): number {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: SCHOOL_TIME_ZONE, year: 'numeric' }).format(now))
}

/**
 * Anos aceitos como vigente: o do calendário, o anterior (janeiro, antes de a
 * coordenação encerrar o ano) e o próximo (dezembro, ano já encerrado).
 * Evita um ano digitado errado virar padrão do sistema inteiro.
 */
export function allowedCurrentAcademicYears(now: Date = new Date()): number[] {
  const year = clockAcademicYear(now)
  return [year - 1, year, year + 1]
}

export function currentAcademicYearSchema(now: Date = new Date()) {
  const allowed = allowedCurrentAcademicYears(now)
  return z.number().int().refine((year) => allowed.includes(year), {
    message: `O ano letivo vigente precisa ser ${allowed.join(', ').replace(/, (\d+)$/, ' ou $1')}.`,
  })
}
