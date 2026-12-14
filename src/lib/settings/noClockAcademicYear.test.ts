// Trava de regressão: o ano letivo padrão vem da configuração da coordenação
// (getCurrentAcademicYear / currentYear nas telas), nunca do relógio. Em
// janeiro o relógio já mostra o ano novo enquanto 2026 ainda é o vigente.

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = join(process.cwd(), 'src')
const ALLOWED = new Set(['src/lib/settings/academicYearSettings.ts'])

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
  })
}

describe('ano letivo nunca vem do relógio', () => {
  it('nenhum código usa new Date().getFullYear() como ano', () => {
    const offenders = sourceFiles(SRC)
      .map((path) => relative(process.cwd(), path))
      .filter((path) => !ALLOWED.has(path) && readFileSync(path, 'utf8').includes('new Date().getFullYear()'))
    expect(offenders).toEqual([])
  })
})
