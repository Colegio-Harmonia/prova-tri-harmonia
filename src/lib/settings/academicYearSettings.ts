// Ano letivo vigente salvo pela coordenação (application_settings).
//
// Todo padrão de ano do sistema (prova nova, atividade, reforço, planejamento,
// Desempenho, painel) vem daqui, nunca de `new Date().getFullYear()`.

import { eq } from 'drizzle-orm'
import { db } from '@/db/client'
import { administrativeAudit, applicationSettings } from '@/db/schema'
import { clockAcademicYear, currentAcademicYearSchema } from './academicYear'

export const CURRENT_ACADEMIC_YEAR_KEY = 'current_academic_year'

export type CurrentAcademicYear = { year: number; configured: boolean }

type Executor = Pick<typeof db, 'query' | 'insert'>

/** Ano vigente e se ele foi definido pela coordenação (ou é o do relógio). */
export async function readCurrentAcademicYear(executor: Pick<typeof db, 'query'> = db): Promise<CurrentAcademicYear> {
  const setting = await executor.query.applicationSettings.findFirst({ where: eq(applicationSettings.key, CURRENT_ACADEMIC_YEAR_KEY) })
  const saved = Number(setting?.value)
  if (setting && Number.isInteger(saved)) return { year: saved, configured: true }
  return { year: clockAcademicYear(), configured: false }
}

/**
 * Grava o ano vigente dentro de uma transação já aberta e devolve o anterior.
 * A auditoria fica com quem chama: o encerramento do ano registra um evento só.
 */
export async function writeCurrentAcademicYear(executor: Executor, year: number, actorId: number): Promise<CurrentAcademicYear> {
  const previous = await readCurrentAcademicYear(executor)
  const value = String(year)
  await executor.insert(applicationSettings).values({ key: CURRENT_ACADEMIC_YEAR_KEY, value, updatedBy: actorId })
    .onConflictDoUpdate({ target: applicationSettings.key, set: { value, updatedBy: actorId, updatedAt: new Date() } })
  return previous
}

export async function getCurrentAcademicYear(): Promise<number> {
  return (await readCurrentAcademicYear()).year
}

export async function saveCurrentAcademicYear(input: number, actorId: number): Promise<number> {
  const year = currentAcademicYearSchema().parse(input)
  await db.transaction(async (tx) => {
    const previous = await writeCurrentAcademicYear(tx, year, actorId)
    await tx.insert(administrativeAudit).values({
      actorId,
      action: 'current_academic_year_updated',
      previousValue: { year: previous.configured ? previous.year : null, configured: previous.configured },
      nextValue: { year },
    })
  })
  return year
}
