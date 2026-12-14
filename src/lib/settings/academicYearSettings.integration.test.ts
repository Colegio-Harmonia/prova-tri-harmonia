// Ano letivo vigente salvo pela coordenação, contra Postgres real (PGlite).

import { NextRequest } from 'next/server'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createTestDb, pgliteInstalled } from '@/test/pgliteDb'

const state: { db?: unknown; email?: string } = {}
vi.mock('@/db/client', () => ({ get db() { return state.db } }))
vi.mock('@/auth/auth', () => ({ auth: async () => (state.email ? { user: { email: state.email } } : null) }))

describe.skipIf(!pgliteInstalled())('ano letivo vigente (Postgres real)', { timeout: 60_000 }, () => {
  let pg: import('@electric-sql/pglite').PGlite
  let settings: typeof import('./academicYearSettings')

  beforeAll(async () => {
    const created = await createTestDb()
    pg = created.pg
    state.db = created.db
    await pg.exec(`insert into users (id, name, email, role) values (1, 'Coord', 'c@x', 'coordenacao'), (2, 'Prof', 'p@x', 'professor'), (3, 'Dir', 'd@x', 'direcao')`)
    settings = await import('./academicYearSettings')
  })

  afterEach(() => { vi.useRealTimers() })

  const january2027 = () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-01-10T12:00:00-03:00'))
  }

  it('sem configuração salva vale o ano do calendário; salva, não vira com o calendário', async () => {
    january2027()
    expect(await settings.readCurrentAcademicYear()).toEqual({ year: 2027, configured: false })

    expect(await settings.saveCurrentAcademicYear(2026, 1)).toBe(2026)
    expect(await settings.readCurrentAcademicYear()).toEqual({ year: 2026, configured: true })
    expect(await settings.getCurrentAcademicYear()).toBe(2026)

    const audit = await pg.query(`select action, actor_id, previous_value, next_value from administrative_audit order by id`)
    expect(audit.rows).toEqual([{ action: 'current_academic_year_updated', actor_id: 1, previous_value: { year: null, configured: false }, next_value: { year: 2026 } }])
  })

  it('recusa ano fora do anterior/atual/próximo sem gravar nada', async () => {
    january2027()
    await expect(settings.saveCurrentAcademicYear(2030, 1)).rejects.toThrow()
    expect(await settings.getCurrentAcademicYear()).toBe(2026)
    expect((await pg.query(`select count(*)::int as n from administrative_audit`)).rows[0]).toEqual({ n: 1 })
  })

  it('a tela é só de coordenação e direção', async () => {
    january2027()
    const route = await import('@/app/api/admin/settings/academic-year/route')
    const put = (year: unknown) => new NextRequest('http://test.local/api/admin/settings/academic-year', {
      method: 'PUT', body: JSON.stringify({ year }), headers: { 'Content-Type': 'application/json' },
    })

    state.email = 'p@x'
    expect((await route.GET()).status).toBe(403)
    expect((await route.PUT(put(2027))).status).toBe(403)
    expect(await settings.getCurrentAcademicYear()).toBe(2026)

    state.email = 'd@x'
    const read = await route.GET()
    expect(await read.json()).toEqual({ year: 2026, configured: true, allowedYears: [2026, 2027, 2028] })
    expect((await route.PUT(put('2027'))).status).toBe(400)
    expect((await route.PUT(put(2031))).status).toBe(400)
    const saved = await route.PUT(put(2027))
    expect(saved.status).toBe(200)
    expect(await saved.json()).toMatchObject({ year: 2027, configured: true })

    const audit = await pg.query(`select actor_id, previous_value, next_value from administrative_audit order by id desc limit 1`)
    expect(audit.rows[0]).toEqual({ actor_id: 3, previous_value: { year: 2026, configured: true }, next_value: { year: 2027 } })
  })
})
