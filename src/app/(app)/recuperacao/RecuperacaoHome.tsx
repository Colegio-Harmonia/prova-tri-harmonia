'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import RecoveryPdfDownload from './RecoveryPdfDownload'
import { FilterSelect } from '@/components/ui/filter-select'
import { SEGMENT_LABELS } from '@/config/subjects'
import type { RecoveryRoundStatus } from '@/db/schema'
import { periodLabel } from '@/lib/recovery/recoveryPlan'
import { ROUND_STATUS_LABELS } from '@/lib/recovery/labels'
import RecoveryDashboard from './RecoveryDashboard'
import { latestAcademicYear, matchesRecoveryPeriod } from '@/lib/recovery/recoveryDashboardModel'

type Round = { id: number; createdBy: number; ownerName?: string; aeeGeneratedCount?: number; segment: keyof typeof SEGMENT_LABELS; academicYear: number; classLabel: string; subject: string; gradeYear: number; bimester: number | null; semester: number | null; status: RecoveryRoundStatus; studentCount: number; readyCount: number; generatingCount: number; printedAt: string | null; approvedAt: string | null }

type Tab = 'painel' | 'lotes' | 'fila'
const defaultFilters = { segment: '', grade: '', year: '', bimester: '', semester: '', subject: '', status: '', owner: '', aee: '' }
const options = (values: string[]) => [...new Set(values)].sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }))
  .map(value => ({ value, label: value }))

function StatusPill({ status }: { status: RecoveryRoundStatus }) {
  const approved = status === 'aprovado' || status === 'impresso'
  return <div className="flex flex-wrap items-center gap-2">
    <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${approved
      ? 'bg-status-success-surface text-status-success-content' : 'bg-content-muted text-content-inverse'}`}>
      {approved ? 'Aprovado' : 'Aguardando aprovação'}
    </span>
    <span className="text-xs text-content-muted">{ROUND_STATUS_LABELS[status]}</span>
  </div>
}

export default function RecuperacaoHome({ isSuperuser }: { isSuperuser: boolean }) {
  // Painel é a tela de pouso; lotes e fila de impressão seguem como abas. A aba
  // fica na URL (?aba=lotes) para quem abre um lote e volta não cair no painel.
  const [tab, setTabState] = useState<Tab>('painel')
  useEffect(() => {
    const aba = new URLSearchParams(window.location.search).get('aba')
    if (aba === 'lotes' || aba === 'fila') setTabState(aba)
  }, [])
  const setTab = (next: Tab) => {
    setTabState(next)
    const url = new URL(window.location.href)
    if (next === 'painel') url.searchParams.delete('aba')
    else url.searchParams.set('aba', next)
    window.history.replaceState(null, '', url)
  }
  const [rounds, setRounds] = useState<Round[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filters, setFilters] = useState(defaultFilters)

  useEffect(() => {
    let cancelled = false
    fetch('/api/recovery?incluirAee=1', { cache: 'no-store' }).then(async (response) => {
      const body = await response.json()
      if (cancelled) return
      if (!response.ok) setError(body.error ?? 'Não foi possível carregar os lotes.')
      else {
        setRounds(body.rounds)
        // Abre no ano letivo mais recente com lote (o vigente); "Todos" continua disponível.
        setFilters(current => current.year ? current : { ...current, year: latestAcademicYear(body.rounds) })
      }
    }).catch(() => !cancelled && setError('Não foi possível carregar os lotes.'))
    return () => { cancelled = true }
  }, [])

  const filtered = useMemo(() => (rounds ?? []).filter(round =>
    (!filters.segment || filters.segment === round.segment)
    && (!filters.grade || filters.grade === String(round.gradeYear))
    && matchesRecoveryPeriod(round, filters)
    && (!filters.subject || filters.subject === round.subject)
    && (!filters.status || filters.status === round.status)
    && (!filters.owner || filters.owner === String(round.createdBy))
    && (!filters.aee || (round.aeeGeneratedCount ?? 0) > 0)
  ), [rounds, filters])

  // Fila de impressão: lotes aprovados agrupados por sala, os não impressos primeiro.
  const queue = useMemo(() => {
    const bySala = new Map<string, Round[]>()
    for (const round of filtered) {
      if (round.status !== 'aprovado' && round.status !== 'impresso' && !round.printedAt && !round.approvedAt) continue
      bySala.set(round.classLabel, [...(bySala.get(round.classLabel) ?? []), round])
    }
    return [...bySala.entries()].map(([sala, items]) => ({ sala, items: items.sort((a, b) => Number(a.status === 'impresso') - Number(b.status === 'impresso') || a.subject.localeCompare(b.subject, 'pt-BR')) }))
      .sort((a, b) => a.sala.localeCompare(b.sala, 'pt-BR'))
  }, [filtered])
  const waiting = (rounds ?? []).filter((round) => round.status === 'em_aprovacao').length
  const pendingPrint = (rounds ?? []).filter((round) => round.status === 'aprovado').length

  if (error) return <p className="rounded border border-status-danger-border bg-status-danger-surface p-4 text-sm text-status-danger-content">{error}</p>
  if (!rounds) return <p className="text-sm text-content-secondary">Carregando…</p>

  const initialYear = latestAcademicYear(rounds)
  const owners = [...new Map(rounds.filter(round => round.ownerName)
    .map(round => [round.createdBy, round.ownerName!])).entries()]
    .map(([id, name]) => ({ value: String(id), label: name })).sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'))
  const config: Array<{ key: keyof typeof filters; label: string; options: Array<{ value: string; label: string }> }> = [
    { key: 'segment', label: 'Segmento', options: options(rounds.map(round => round.segment)).map(item => ({ ...item, label: SEGMENT_LABELS[item.value as Round['segment']] ?? item.value })) },
    { key: 'grade', label: 'Série', options: options(rounds.filter(round => !filters.segment || round.segment === filters.segment)
      .map(round => String(round.gradeYear))).map(item => ({ ...item, label: `${item.value}º ano` })) },
    { key: 'year', label: 'Ano letivo', options: options(rounds.map(round => String(round.academicYear))) },
    { key: 'bimester', label: 'Bimestre', options: [1, 2, 3, 4].map(item => ({ value: String(item), label: `${item}º bimestre` })) },
    { key: 'semester', label: 'Semestre', options: [1, 2].map(item => ({ value: String(item), label: `${item}º semestre` })) },
    { key: 'subject', label: 'Disciplina', options: options(rounds.map(round => round.subject)) },
    { key: 'status', label: 'Status', options: Object.entries(ROUND_STATUS_LABELS).map(([value, label]) => ({ value, label })) },
    ...(isSuperuser ? [{ key: 'owner' as const, label: 'Responsável', options: owners }] : []),
    { key: 'aee', label: 'Atendimento AEE', options: [{ value: 'sim', label: 'AEE com prova gerada' }] },
  ]

  return <div className="space-y-5">
    <div className="rounded border border-border bg-surface p-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {config.map(field => <FilterSelect key={field.key} id={`recovery-filter-${field.key}`}
          label={field.label} value={filters[field.key]} options={field.options}
          onChange={value => setFilters(current => ({ ...current, [field.key]: value, ...(field.key === 'segment' ? { grade: '' } : {}) }))} />)}
      </div>
      {Object.entries(filters).some(([key, value]) => value !== (key === 'year' ? initialYear : '')) && <button type="button" onClick={() => setFilters({ ...defaultFilters, year: initialYear })}
        className="mt-3 min-h-10 text-xs font-medium text-content-secondary underline">Limpar filtros</button>}
    </div>
    <div role="tablist" className="flex gap-2 border-b border-border">
      {([['painel', 'Painel'], ['lotes', `Lotes${isSuperuser && waiting ? ` · ${waiting} aguardando você` : ''}`], ['fila', `Fila de impressão${pendingPrint ? ` · ${pendingPrint}` : ''}`]] as const).map(([key, label]) =>
        <button key={key} role="tab" aria-selected={tab === key} type="button" onClick={() => setTab(key)} className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${tab === key ? 'border-harmonia-green text-content-primary' : 'border-transparent text-content-secondary hover:text-content-primary'}`}>{label}</button>)}
    </div>

    {tab === 'painel' && <RecoveryDashboard filters={filters} />}

    {tab === 'lotes' && (rounds.length === 0
      ? <div className="rounded-xl border border-border bg-surface p-6 text-sm text-content-secondary">Nenhum lote ainda. Abra a página da turma em <Link href="/turmas" className="font-medium text-harmonia-green underline">Turmas</Link> e use “Prova de recuperação”.</div>
      : filtered.length === 0 ? <p className="rounded border border-border bg-surface p-5 text-sm text-content-secondary">Nenhum lote corresponde aos filtros.</p>
      : <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
        {filtered.map((round) => <li key={round.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div className="min-w-0">
            <p className="font-medium text-content-primary">{round.classLabel} · {round.subject}</p>
            <p className="mt-1 text-xs text-content-muted">{round.gradeYear}º ano · {periodLabel(round.bimester, round.semester)} · {round.studentCount} aluno(s){round.generatingCount ? ` · ${round.generatingCount} em geração` : ''}</p>
          </div>
          <div className="flex items-center gap-3">{Boolean(round.aeeGeneratedCount) && <span className="rounded bg-status-info-surface px-2 py-1 text-xs font-semibold text-status-info-content">{round.aeeGeneratedCount} AEE com prova</span>}<StatusPill status={round.status} /><Link href={`/recuperacao/${round.id}`} className="text-sm font-medium text-harmonia-green hover:underline">Abrir lote →</Link></div>
        </li>)}
      </ul>)}

    {tab === 'fila' && (queue.length === 0
      ? <div className="rounded-xl border border-border bg-surface p-6 text-sm text-content-secondary">Nenhum lote aprovado para impressão.</div>
      : <div className="space-y-4">{queue.map(({ sala, items }) => <section key={sala} className="rounded-xl border border-border bg-surface">
        <h2 className="border-b border-border px-5 py-3 font-semibold text-content-primary">{sala}</h2>
        <ul className="divide-y divide-border">{items.map((round) => <li key={round.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div><p className="font-medium text-content-primary">{round.subject} · {periodLabel(round.bimester, round.semester)}</p><p className="mt-1 text-xs text-content-muted">{(round.approvedAt || round.printedAt) && (round.status === 'aberto' || round.status === 'em_aprovacao') ? 'PDF das provas já aprovadas' : `${round.readyCount} prova(s) individual(is)`}{round.printedAt ? ` · baixado em ${new Date(round.printedAt).toLocaleDateString('pt-BR')}` : ''}</p></div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill status={round.status} />
            <Link href={`/recuperacao/${round.id}`} className="rounded-md border border-border px-3 py-2 text-sm font-medium text-harmonia-green">Abrir lote</Link>
            <RecoveryPdfDownload roundId={round.id} doc="prova" compact />
            <RecoveryPdfDownload roundId={round.id} doc="gabarito" compact />
          </div>
        </li>)}</ul>
      </section>)}<p className="text-xs text-content-muted">O PDF junta as provas da sala em ordem alfabética, com o nome do aluno no topo de cada página e cada aluno começando numa folha nova (frente e verso). Montar o PDF leva alguns segundos por aluno.</p></div>)}
  </div>
}
