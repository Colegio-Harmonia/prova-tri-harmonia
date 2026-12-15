import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ArchivedPageContent from './ArchivedPageContent'

vi.mock('next/link', () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }))

// Servidor de mentira: duas provas de 2025, arquivadas em lote ou uma a uma.
type FakeExam = { id: number; archived: boolean; yearBatch: boolean }

let dom: JSDOM
let root: Root
let host: HTMLElement
let exams: FakeExam[]
let calls: string[]

function examRow(exam: FakeExam) {
  return {
    id: exam.id, segment: 'anos-finais', gradeYear: 7, academicYear: 2025, subject: 'Matemática', bimester: 3, status: 'corrigido',
    examKind: 'prova', assessmentKind: 'padrao', scoringMethod: 'percentual', questionCount: 6, createdAt: '2025-06-15T12:00:00.000Z',
    assignedTo: 2, assigneeName: 'Professora Teste', provaDocUrl: null, gabaritoDocUrl: null, mapaDocUrl: null, imageSummary: null,
    archivedAt: exam.archived ? '2026-12-15T12:00:00.000Z' : null,
  }
}

function json(body: unknown) {
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }))
}

function fakeServer(url: string, options?: RequestInit) {
  const method = options?.method ?? 'GET'
  calls.push(`${method} ${url}`)
  const active = exams.filter((exam) => !exam.archived)
  if (url.startsWith('/api/admin/academic-year-archive')) {
    if (method === 'POST') {
      for (const exam of active) Object.assign(exam, { archived: true, yearBatch: true })
      return json({ result: { toArchive: active.length } })
    }
    if (method === 'DELETE') {
      const batch = exams.filter((exam) => exam.yearBatch)
      for (const exam of batch) Object.assign(exam, { archived: false, yearBatch: false })
      return json({ result: { restored: batch.length } })
    }
    const archivedCount = exams.length - active.length
    return json({
      years: [{ academicYear: 2025, active: active.length, archived: archivedCount, yearBatch: exams.filter((exam) => exam.yearBatch).length }],
      preview: {
        academicYear: 2025, blockedReason: null, toArchive: active.length, kept: { inCorrection: 0, activeRecovery: 0 },
        alreadyArchived: archivedCount, byKind: { prova: active.length }, preservedResults: { corrections: 10, reviewed: 10 },
        confirmationText: 'ARQUIVAR 2025',
      },
    })
  }
  if (url.startsWith('/api/exams/filters')) return json({ subjects: ['Matemática'], academicYears: [2025], assignees: [] })
  const restore = url.match(/^\/api\/exams\/(\d+)\/archive$/)
  if (restore && method === 'DELETE') {
    Object.assign(exams.find((exam) => exam.id === Number(restore[1]))!, { archived: false, yearBatch: false })
    return json({ ok: true })
  }
  if (url.startsWith('/api/exams?')) {
    const archived = exams.filter((exam) => exam.archived)
    return json({ exams: archived.map(examRow), total: archived.length })
  }
  throw new Error(`rota inesperada no teste: ${method} ${url}`)
}

async function settle() {
  for (let i = 0; i < 8; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

async function render(showYearPanel: boolean) {
  await act(async () => root.render(<ArchivedPageContent showYearPanel={showYearPanel} defaultYear={2025} currentUserId={2} isCoordenacao={showYearPanel} />))
  await settle()
}

const listedIds = () => [...new Set([...host.querySelectorAll('a[href^="/gerar/"]')].map((link) => link.getAttribute('href')))]
const text = () => host.textContent ?? ''
const button = (label: string) => [...host.querySelectorAll('button')].find((item) => item.textContent === label)

async function click(element: HTMLElement | undefined) {
  expect(element).toBeDefined()
  await act(async () => { element!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  await settle()
}

async function archiveYear() {
  const input = host.querySelector('form input') as HTMLInputElement
  const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setValue.call(input, 'ARQUIVAR 2025')
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  await act(async () => { host.querySelector('form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })) })
  await settle()
}

beforeEach(() => {
  calls = []
  dom = new JSDOM('<div id="root"></div>', { url: 'https://prova.test/arquivadas' })
  vi.stubGlobal('window', dom.window); vi.stubGlobal('document', dom.window.document); vi.stubGlobal('navigator', dom.window.navigator)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('fetch', vi.fn(fakeServer))
  dom.window.confirm = () => true
  host = document.getElementById('root')!
  root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); dom.window.close(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('Arquivadas: painel do ano e lista se atualizam juntos', () => {
  it('arquivar o ano mostra as provas na lista e desfazer as tira, sem recarregar a página', async () => {
    exams = [{ id: 201, archived: false, yearBatch: false }, { id: 202, archived: false, yearBatch: false }]
    await render(true)
    expect(listedIds()).toEqual([])
    expect(text()).toContain('Nenhuma prova encontrada')

    await archiveYear()
    expect(text()).toContain('2 prova(s) de 2025 arquivada(s)')
    expect(listedIds()).toEqual(['/gerar/201/revisar', '/gerar/202/revisar'])

    await click(button('Desfazer arquivamento do ano'))
    expect(text()).toContain('2 prova(s) de 2025 voltaram para a lista ativa')
    expect(listedIds()).toEqual([])
  })

  it('restaurar uma prova na lista atualiza os números do painel do ano', async () => {
    exams = [{ id: 201, archived: true, yearBatch: true }, { id: 202, archived: true, yearBatch: true }]
    await render(true)
    expect(text()).toContain('2 prova(s) de 2025 foram arquivadas em lote.')

    await click(button('Restaurar'))
    expect(listedIds()).toEqual(['/gerar/202/revisar'])
    expect(text()).toContain('1 prova(s) de 2025 foram arquivadas em lote.')
    expect(text()).toContain('1 serão arquivadas')
  })

  it('restaurar na lista tira o aviso do último arquivamento do ano', async () => {
    exams = [{ id: 201, archived: false, yearBatch: false }, { id: 202, archived: false, yearBatch: false }]
    await render(true)
    await archiveYear()
    expect(text()).toContain('2 prova(s) de 2025 arquivada(s)')

    await click(button('Restaurar'))
    expect(text()).not.toContain('2 prova(s) de 2025 arquivada(s)')
    expect(text()).toContain('1 prova(s) de 2025 foram arquivadas em lote.')
  })

  it('para o professor não há painel do ano e restaurar não consulta o arquivamento do ano', async () => {
    exams = [{ id: 201, archived: true, yearBatch: false }]
    await render(false)
    expect(text()).not.toContain('Arquivar um ano letivo')

    await click(button('Restaurar'))
    expect(listedIds()).toEqual([])
    expect(calls.some((call) => call.includes('/api/admin/academic-year-archive'))).toBe(false)
  })
})
