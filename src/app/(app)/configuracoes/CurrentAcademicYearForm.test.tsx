// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ACADEMIC_YEAR_CHANGED_EVENT } from '@/lib/settings/academicYearEvents'
import CurrentAcademicYearForm from './CurrentAcademicYearForm'

vi.mock('next/link', () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }))

let root: Root
let host: HTMLElement
let saved: number[]
let events: number

function fakeServer(url: string, options?: RequestInit) {
  if (url !== '/api/admin/settings/academic-year' || options?.method !== 'PUT') throw new Error(`rota inesperada no teste: ${url}`)
  const { year } = JSON.parse(String(options.body))
  if (year === 2025) return Promise.resolve(new Response(JSON.stringify({ error: 'Ano fora do intervalo.' }), { status: 400, headers: { 'Content-Type': 'application/json' } }))
  saved.push(year)
  return Promise.resolve(new Response(JSON.stringify({ year }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
}

async function settle() {
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

async function chooseAndSave(year: number) {
  const select = host.querySelector('select') as HTMLSelectElement
  await act(async () => {
    select.value = String(year)
    select.dispatchEvent(new window.Event('change', { bubbles: true }))
  })
  await act(async () => { (host.querySelector('button[type="submit"]') as HTMLButtonElement).click() })
  await settle()
}

const countEvent = () => { events += 1 }

beforeEach(async () => {
  saved = []
  events = 0
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('fetch', vi.fn(fakeServer))
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  window.addEventListener(ACADEMIC_YEAR_CHANGED_EVENT, countEvent)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => root.render(<CurrentAcademicYearForm initialYear={2026} configured={false} allowedYears={[2025, 2026, 2027]} />))
})
afterEach(async () => {
  window.removeEventListener(ACADEMIC_YEAR_CHANGED_EVENT, countEvent)
  await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks()
})

describe('Configurações: ano letivo vigente', () => {
  it('ao salvar, avisa o cartão de encerramento para recarregar', async () => {
    await chooseAndSave(2027)
    expect(saved).toEqual([2027])
    expect(events).toBe(1)
    expect(host.textContent).toContain('Ano letivo vigente: 2027.')
  })

  it('sem salvar (erro ou cancelado), não avisa nada', async () => {
    await chooseAndSave(2025)
    expect(host.textContent).toContain('Ano fora do intervalo.')
    vi.mocked(window.confirm).mockReturnValue(false)
    await chooseAndSave(2027)
    expect(saved).toEqual([])
    expect(events).toBe(0)
  })
})
