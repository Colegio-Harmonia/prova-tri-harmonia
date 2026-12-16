// @vitest-environment jsdom
// A janela precisa existir antes de o React carregar; senão ele não escuta a
// digitação ('input') e o teste não veria a confirmação digitada.
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type AcademicYearChange, announceAcademicYearChange, onAcademicYearChange } from '@/lib/settings/academicYearEvents'
import AcademicYearClosingCard from './AcademicYearClosingCard'

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
vi.mock('next/link', () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }))

// Servidor de mentira: 2026 vigente; encerrar troca para 2027, reabrir volta.
let root: Root
let host: HTMLElement
let current: number
let posts: unknown[]
let singular: boolean
// Recuperação de 2026 (só aparece quando o teste liga).
let recovery: Record<string, unknown> | null
let recoveryArchiveFails: boolean

function recoveryState() {
  return {
    academicYear: 2026, blockedReason: null, rounds: 185, roundsByStatus: { aberto: 63, impresso: 56 }, exams: 422,
    pendingCorrections: 125, preservedResults: { corrections: 600, reviewed: 500 }, confirmationText: 'ARQUIVAR RECUPERAÇÃO 2026', archived: null,
  }
}

function closingState() {
  const closedLast = current === 2027
  if (singular) {
    return {
      currentAcademicYear: 2026, configured: true, reopen: null,
      closing: {
        academicYear: 2026, nextAcademicYear: 2027, blockedReason: null, toArchive: 1, byKind: { atividade: 1 }, alreadyArchived: 0,
        inCorrection: { exams: 1, pendingCorrections: 1 }, activeRecovery: { exams: 1, rounds: 1, roundsByStatus: { aberto: 1 } },
        preservedResults: { corrections: 1, reviewed: 0 }, nextYearPlans: 1, confirmationText: 'ENCERRAR 2026',
      },
    }
  }
  return {
    currentAcademicYear: current,
    configured: true,
    closing: {
      academicYear: current,
      nextAcademicYear: current + 1,
      blockedReason: closedLast ? 'Só dá para encerrar 2027 a partir de 1º de janeiro de 2027.' : null,
      toArchive: 1300,
      byKind: { prova: 1200, atividade: 100 },
      alreadyArchived: 531,
      inCorrection: { exams: 54, pendingCorrections: 1043 },
      activeRecovery: { exams: 400, rounds: 185, roundsByStatus: { aberto: 63, impresso: 56 } },
      preservedResults: { corrections: 6000, reviewed: 5000 },
      nextYearPlans: 2,
      confirmationText: `ENCERRAR ${current}`,
    },
    reopen: closedLast ? { academicYear: 2026, closedAt: '2026-12-15T18:00:00.000Z', closedBy: 'Diretora', blockedReason: null } : null,
    recovery,
  }
}

function json(body: unknown) {
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }))
}

function fakeServer(url: string, options?: RequestInit) {
  if (url !== '/api/admin/academic-year-closing') throw new Error(`rota inesperada no teste: ${url}`)
  if (options?.method !== 'POST') return json(closingState())
  const body = JSON.parse(String(options.body))
  posts.push(body)
  if (body.action === 'encerrar' && body.academicYear !== current) {
    return Promise.resolve(new Response(JSON.stringify({ error: `Só o ano letivo vigente pode ser encerrado. O vigente é ${current}.` }), { status: 409, headers: { 'Content-Type': 'application/json' } }))
  }
  if (body.action === 'arquivar_recuperacao') {
    if (recoveryArchiveFails) {
      return Promise.resolve(new Response(JSON.stringify({ error: '1 lote ainda tem prova sendo gerada ou aprovação em andamento. Espere terminar e tente de novo.' }), { status: 409, headers: { 'Content-Type': 'application/json' } }))
    }
    recovery = { ...recoveryState(), rounds: 0, roundsByStatus: {}, exams: 0, pendingCorrections: 0, archived: { archivedAt: '2026-12-16T13:00:00.000Z', archivedBy: 'Diretora', rounds: 185, exams: 422 } }
    return json({ ok: true, result: { academicYear: 2026, rounds: 185, exams: 422 } })
  }
  if (body.action === 'desarquivar_recuperacao') {
    recovery = recoveryState()
    return json({ ok: true, result: { academicYear: 2026, rounds: 185, exams: 422 } })
  }
  if (body.action === 'encerrar') {
    current = 2027
    return json({ ok: true, result: { academicYear: 2026, currentAcademicYear: 2027, archived: 1300, keptActiveRecovery: 400 } })
  }
  current = 2026
  return json({ ok: true, result: { academicYear: 2026, currentAcademicYear: 2026, restored: 1300 } })
}

async function settle() {
  for (let i = 0; i < 8; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

const text = () => host.textContent ?? ''
const button = (label: string) => [...host.querySelectorAll('button')].find((item) => item.textContent === label)

async function type(value: string) {
  const input = host.querySelector('form input') as HTMLInputElement
  const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setValue.call(input, value)
    input.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
}

beforeEach(async () => {
  current = 2026
  singular = false
  recovery = null
  recoveryArchiveFails = false
  posts = []
  refresh.mockClear()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('fetch', vi.fn(fakeServer))
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => root.render(<AcademicYearClosingCard />))
  await settle()
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('Configurações: encerrar o ano letivo', () => {
  it('mostra a prévia e só libera o botão com a confirmação digitada', async () => {
    expect(text()).toContain('Encerrar o ano letivo 2026')
    expect(text()).toContain('1.300 itens de 2026 vão para Arquivadas (1.200 provas, 100 atividades)')
    expect(text()).toContain('54 desses itens ainda têm correção em andamento (1.043 correções pendentes')
    expect(text()).toContain('Ficam de fora 400 provas de recuperação, de 185 lotes ainda não arquivados (63 abertos, 56 impressos)')
    expect(text()).toContain('Há 2 planejamentos de 2027 cadastrados.')

    const submit = button('Encerrar 2026')!
    expect(submit.disabled).toBe(true)
    await type('ENCERRAR 2025')
    expect(submit.disabled).toBe(true)
    await type('encerrar 2026')
    expect(submit.disabled).toBe(false)
    expect(posts).toEqual([])
  })

  it('encerrar avisa o novo ano vigente, atualiza a página e oferece reabrir', async () => {
    const announced: AcademicYearChange[] = []
    const stop = onAcademicYearChange((change) => announced.push(change))
    await type('ENCERRAR 2026')
    await act(async () => { button('Encerrar 2026')!.click() })
    await settle()

    expect(posts).toEqual([{ action: 'encerrar', academicYear: 2026, confirmation: 'ENCERRAR 2026' }])
    expect(text()).toContain('2026 encerrado. 2027 é o ano letivo vigente, e 1.300 itens foram para Arquivadas.')
    expect(refresh).toHaveBeenCalled()
    expect(text()).toContain('Só dá para encerrar 2027 a partir de 1º de janeiro de 2027.')
    expect(host.querySelector('form')).toBeNull()
    expect(text()).toContain('2026 foi encerrado em 15/12/2026 por Diretora.')

    await act(async () => { button('Reabrir 2026')!.click() })
    await settle()
    expect(posts).toContainEqual({ action: 'reabrir', academicYear: 2026 })
    expect(text()).toContain('2026 reaberto: é de novo o ano letivo vigente, e 1.300 itens voltaram à visão ativa.')
    expect(button('Reabrir 2026')).toBeUndefined()
    // O formulário ao lado recebe o ano novo a cada troca; o próprio aviso não apaga a mensagem do cartão.
    expect(announced).toEqual([{ year: 2027, source: 'encerramento' }, { year: 2026, source: 'encerramento' }])
    stop()
  })

  it('usa o singular quando o número é 1', async () => {
    singular = true
    await act(async () => root.render(<AcademicYearClosingCard key="singular" />))
    await settle()
    expect(text()).toContain('1 item de 2026 vai para Arquivadas (1 atividade).')
    expect(text()).toContain('1 desses itens ainda tem correção em andamento (1 correção pendente de alunos presentes)')
    expect(text()).toContain('Ficam de fora 1 prova de recuperação, de 1 lote ainda não arquivado (1 aberto)')
    expect(text()).toContain('Há 1 planejamento de 2027 cadastrado. O resultado de aluno ligado aos itens arquivados continua valendo.')
  })

  it('recarrega a prévia quando o ano vigente é salvo no formulário ao lado', async () => {
    await type('ENCERRAR 2026')
    current = 2027
    await act(async () => { announceAcademicYearChange({ year: 2027, source: 'formulario' }) })
    await settle()
    expect(text()).toContain('Encerrar o ano letivo 2027')
    expect(text()).toContain('Só dá para encerrar 2027 a partir de 1º de janeiro de 2027.')
    expect(host.querySelector('form')).toBeNull()

    current = 2026
    await act(async () => { announceAcademicYearChange({ year: 2026, source: 'formulario' }) })
    await settle()
    expect(text()).toContain('Encerrar o ano letivo 2026')
    expect((host.querySelector('form input') as HTMLInputElement).value).toBe('')
    expect(posts).toEqual([])
  })

  it('com a prévia velha, o erro do servidor aparece e o cartão mostra o ano certo', async () => {
    current = 2027
    await type('ENCERRAR 2026')
    await act(async () => { button('Encerrar 2026')!.click() })
    await settle()
    expect(posts).toEqual([{ action: 'encerrar', academicYear: 2026, confirmation: 'ENCERRAR 2026' }])
    expect(text()).toContain('Só o ano letivo vigente pode ser encerrado. O vigente é 2027.')
    expect(text()).toContain('Encerrar o ano letivo 2027')
    expect(refresh).not.toHaveBeenCalled()
  })

  it('reabrir pede confirmação antes de mudar alguma coisa', async () => {
    current = 2027
    await act(async () => root.render(<AcademicYearClosingCard key="de-novo" />))
    await settle()
    vi.mocked(window.confirm).mockReturnValue(false)
    await act(async () => { button('Reabrir 2026')!.click() })
    await settle()
    expect(posts).toEqual([])
  })
})

describe('Configurações: arquivar a recuperação do ano encerrado', () => {
  async function showRecovery(values: Record<string, unknown> = {}) {
    current = 2027
    recovery = { ...recoveryState(), ...values }
    await act(async () => root.render(<AcademicYearClosingCard key="recuperacao" />))
    await settle()
  }

  it('mostra o que vai sair e só libera o botão com a confirmação, com ou sem acento', async () => {
    await showRecovery()
    expect(text()).toContain('Recuperação de 2026')
    expect(text()).toContain('185 lotes de recuperação continuam ativos (63 abertos, 56 impressos), com 422 provas.')
    expect(text()).toContain('125 correções pendentes de alunos presentes ficam como estão, sem nota.')
    expect(text()).toContain('as notas de recuperação já corrigidas continuam no histórico dos alunos, nos relatórios e no boletim do Hub')

    const submit = button('Arquivar a recuperação de 2026')!
    expect(submit.disabled).toBe(true)
    await type('ARQUIVAR RECUPERAÇÃO 2025')
    expect(submit.disabled).toBe(true)
    await type('arquivar recuperacao 2026')
    expect(submit.disabled).toBe(false)
    expect(posts).toEqual([])
  })

  it('arquiva, avisa, atualiza a página e oferece desarquivar com confirmação', async () => {
    await showRecovery()
    await type('arquivar recuperacao 2026')
    await act(async () => { button('Arquivar a recuperação de 2026')!.click() })
    await settle()
    expect(posts).toEqual([{ action: 'arquivar_recuperacao', academicYear: 2026, confirmation: 'arquivar recuperacao 2026' }])
    expect(text()).toContain('Recuperação de 2026 arquivada: 185 lotes e 422 provas saíram da visão ativa.')
    expect(refresh).toHaveBeenCalled()
    expect(text()).toContain('A recuperação de 2026 foi arquivada em 16/12/2026 por Diretora (185 lotes, 422 provas).')
    expect(host.querySelector('form')).toBeNull()

    vi.mocked(window.confirm).mockReturnValueOnce(false)
    await act(async () => { button('Desarquivar a recuperação de 2026')!.click() })
    await settle()
    expect(posts).toHaveLength(1)

    await act(async () => { button('Desarquivar a recuperação de 2026')!.click() })
    await settle()
    expect(posts[1]).toEqual({ action: 'desarquivar_recuperacao', academicYear: 2026 })
    expect(text()).toContain('Recuperação de 2026 desarquivada: 185 lotes e 422 provas voltaram à visão ativa.')
    expect(button('Arquivar a recuperação de 2026')).toBeDefined()
  })

  it('usa o singular e mostra o bloqueio no lugar do botão', async () => {
    await showRecovery({ rounds: 1, roundsByStatus: { impresso: 1 }, exams: 1, pendingCorrections: 1, blockedReason: '1 lote ainda tem prova sendo gerada ou aprovação em andamento. Espere terminar e tente de novo.' })
    expect(text()).toContain('1 lote de recuperação continua ativo (1 impresso), com 1 prova.')
    expect(text()).toContain('1 correção pendente de alunos presentes fica como está, sem nota.')
    expect(text()).toContain('1 lote ainda tem prova sendo gerada')
    expect(button('Arquivar a recuperação de 2026')).toBeUndefined()
    expect(host.querySelector('form')).toBeNull()
  })

  it('se o servidor recusar, mostra o erro e limpa a confirmação', async () => {
    await showRecovery()
    recoveryArchiveFails = true
    await type('ARQUIVAR RECUPERAÇÃO 2026')
    await act(async () => { button('Arquivar a recuperação de 2026')!.click() })
    await settle()
    expect(text()).toContain('1 lote ainda tem prova sendo gerada ou aprovação em andamento.')
    expect((host.querySelector('form input') as HTMLInputElement).value).toBe('')
    expect(refresh).not.toHaveBeenCalled()
  })
})
