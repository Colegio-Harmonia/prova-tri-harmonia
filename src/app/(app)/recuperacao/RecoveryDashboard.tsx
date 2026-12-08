'use client'

// Painel da recuperação (01/12/2026): tela de pouso de /recuperacao. Mostra
// quantos alunos estão em recuperação, em quais salas e disciplinas, e quanto
// disso é de alunos do AEE. Os dados vêm de /api/recovery/dashboard (sem nome
// de aluno) e os filtros da barra de cima são aplicados aqui, no navegador.
// Gráficos em HTML/CSS com os tokens do tema: crescem ao abrir e se ajustam
// com transição quando um filtro muda (sem animação com movimento reduzido).

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  comparisonPeriod, filterRecoveryEntries, summarizeRecoveryDashboard, summarizeRecoveryYears,
  type AeeSplit, type RecoveryAeeSituation, type RecoveryDashboardEntry, type RecoveryDashboardFilters,
} from '@/lib/recovery/recoveryDashboardModel'

const SITUATIONS: Array<{ key: RecoveryAeeSituation; label: string; fill: string }> = [
  { key: 'aee', label: 'AEE', fill: 'bg-status-info' },
  { key: 'comum', label: 'Demais alunos', fill: 'bg-action-primary' },
  { key: 'verificar', label: 'A verificar', fill: 'bg-content-muted' },
]

const integer = new Intl.NumberFormat('pt-BR')
const decimal = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const percent = (part: number, whole: number) => whole ? Math.round((part / whole) * 100) : 0
const plural = (count: number, one: string, many: string) => `${integer.format(count)} ${count === 1 ? one : many}`

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    setReduced(query.matches)
    const update = () => setReduced(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return reduced
}

/** Fica true no quadro seguinte à montagem, para as barras crescerem a partir do zero. */
function useEntered() {
  const [entered, setEntered] = useState(false)
  useEffect(() => {
    const frame = requestAnimationFrame(() => setEntered(true))
    return () => cancelAnimationFrame(frame)
  }, [])
  return entered
}

/** Conta do valor anterior até o novo (ease-out); com movimento reduzido, mostra direto. */
function useCountUp(target: number, duration = 900) {
  const reduced = usePrefersReducedMotion()
  const [value, setValue] = useState(0)
  const current = useRef(0)
  useEffect(() => {
    if (reduced) { current.current = target; setValue(target); return }
    const from = current.current
    const start = performance.now()
    let frame = 0
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration)
      const next = from + (target - from) * (1 - Math.pow(1 - progress, 3))
      current.current = next
      setValue(next)
      if (progress < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [target, duration, reduced])
  return value
}

function AnimatedNumber({ value, suffix = '' }: { value: number; suffix?: string }) {
  const shown = useCountUp(value)
  return <>{integer.format(Math.round(shown))}{suffix}</>
}

function Legend({ split }: { split: AeeSplit }) {
  return <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-content-secondary">
    {SITUATIONS.filter(item => item.key !== 'verificar' || split.verificar > 0).map(item =>
      <li key={item.key} className="flex items-center gap-1.5">
        <span aria-hidden className={`h-2.5 w-2.5 rounded-sm ${item.fill}`} />{item.label}
      </li>)}
  </ul>
}

function splitSentence(split: AeeSplit, one: string, many: string) {
  return SITUATIONS.filter(item => split[item.key] > 0)
    .map(item => `${item.label}: ${plural(split[item.key], one, many)} (${percent(split[item.key], split.total)}%)`).join(' · ')
}

// ---------------------------------------------------------------------------
// Destaque: quanto das recuperações é de alunos do AEE
// ---------------------------------------------------------------------------

function AeeHeadline({ students, recoveries, averageLoad }: ReturnType<typeof summarizeRecoveryDashboard>) {
  const entered = useEntered()
  const share = percent(recoveries.aee, recoveries.total)
  const parts = SITUATIONS.filter(item => recoveries[item.key] > 0)
  return <section aria-labelledby="recovery-aee-headline" className="rounded-xl border border-border bg-surface p-5 sm:p-6">
    <h2 id="recovery-aee-headline" className="text-sm font-medium text-content-secondary">Recuperações de alunos do AEE</h2>
    <div className="mt-2 flex flex-wrap items-end gap-x-4 gap-y-1">
      <p className="text-5xl font-semibold leading-none text-content-primary"><AnimatedNumber value={share} suffix="%" /></p>
      <p className="pb-1 text-sm text-content-secondary">
        das recuperações são de alunos do AEE — {integer.format(recoveries.aee)} de {plural(recoveries.total, 'recuperação', 'recuperações')}.
        {' '}Eles são {plural(students.aee, 'aluno', 'alunos')} de {integer.format(students.total)} em recuperação ({percent(students.aee, students.total)}%).
      </p>
    </div>

    <div role="img" aria-label={`Recuperações por situação no AEE. ${splitSentence(recoveries, 'recuperação', 'recuperações')}`}
      className="mt-5 h-7 transition-[width] duration-1000 ease-out motion-reduce:transition-none" style={{ width: entered ? '100%' : '0%' }}>
      <div className="flex h-full gap-[2px]">
        {parts.map(item => {
          const partShare = percent(recoveries[item.key], recoveries.total)
          return <div key={item.key} title={`${item.label}: ${plural(recoveries[item.key], 'recuperação', 'recuperações')} (${partShare}%)`}
            className={`flex min-w-[3px] basis-0 items-center overflow-visible rounded-[4px] px-2 text-xs font-semibold text-content-inverse transition-[flex-grow] duration-700 ease-out motion-reduce:transition-none ${item.fill}`}
            style={{ flexGrow: recoveries[item.key] }}>
            {partShare >= 8 ? `${partShare}%` : ''}
          </div>
        })}
      </div>
    </div>
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
      <Legend split={recoveries} />
      {recoveries.verificar > 0 && <p className="text-xs text-content-muted">
        {plural(students.verificar, 'aluno não pôde ser conferido', 'alunos não puderam ser conferidos')} no Harmohub.
      </p>}
    </div>

    {averageLoad.aee !== null && averageLoad.comum !== null && <p className="mt-4 rounded-lg bg-surface-subtle px-4 py-3 text-sm text-content-primary">
      Em média, cada aluno do AEE está em recuperação em <strong>{decimal.format(averageLoad.aee)}</strong> disciplina(s);
      {' '}os demais, em <strong>{decimal.format(averageLoad.comum)}</strong>.
    </p>}
  </section>
}

function KpiTile({ label, value, detail }: { label: string; value: number; detail: string }) {
  return <div className="rounded-xl border border-border bg-surface p-4">
    <p className="text-sm text-content-secondary">{label}</p>
    <p className="mt-1 text-3xl font-semibold text-content-primary"><AnimatedNumber value={value} /></p>
    <p className="mt-1 text-xs text-content-muted">{detail}</p>
  </div>
}

// ---------------------------------------------------------------------------
// Barras empilhadas (AEE junto da base, para comparar entre linhas)
// ---------------------------------------------------------------------------

type BarRow = { key: string; label: string; split: AeeSplit; detail?: string; extra?: number }

/** `share` troca o "· N AEE" da ponta da barra pela fatia AEE em %; `highlight` marca linhas (ex.: período filtrado). */
function SplitBars({ rows, one, many, share = false, highlight }: { rows: BarRow[]; one: string; many: string; share?: boolean; highlight?: Set<string> }) {
  const entered = useEntered()
  const max = Math.max(1, ...rows.map(row => row.split.total))
  return <ul className="space-y-1.5">
    {rows.map((row, index) => {
      const parts = SITUATIONS.filter(item => row.split[item.key] > 0)
      const description = `${row.label}: ${plural(row.split.total, one, many)}. ${splitSentence(row.split, one, many)}${row.detail ? `. ${row.detail}` : ''}`
      return <li key={row.key} tabIndex={0} aria-label={description}
        className={`group grid grid-cols-[7rem_minmax(0,1fr)] items-center gap-3 rounded-md px-1 py-0.5 outline-none hover:bg-surface-subtle focus-visible:ring-2 focus-visible:ring-focus sm:grid-cols-[10rem_minmax(0,1fr)] ${highlight?.has(row.key) ? 'bg-surface-subtle' : ''}`}>
        <span className={`line-clamp-2 text-sm leading-tight text-content-primary ${highlight?.has(row.key) ? 'font-semibold' : ''}`} title={row.label}>{row.label}</span>
        <div className="relative flex h-6 items-center">
          <div className="flex h-5 gap-[2px] transition-[width] duration-700 ease-out motion-reduce:transition-none"
            style={{ width: entered ? `calc((100% - 5.5rem) * ${row.split.total / max})` : '0px', transitionDelay: `${Math.min(index, 10) * 35}ms` }}>
            {parts.map((item, partIndex) =>
              <span key={item.key} className={`block h-full min-w-[3px] basis-0 transition-[flex-grow] duration-700 ease-out motion-reduce:transition-none ${item.fill} ${partIndex === parts.length - 1 ? 'rounded-r-[4px]' : ''}`}
                style={{ flexGrow: row.split[item.key] }} />)}
          </div>
          <span className="ml-2 whitespace-nowrap text-xs tabular-nums text-content-secondary">
            <span className="font-semibold text-content-primary">{integer.format(row.split.total)}</span>
            {share
              ? <span className="text-content-muted"> · {percent(row.split.aee, row.split.total)}% AEE</span>
              : row.split.aee > 0 && <span className="text-content-muted"> · {integer.format(row.split.aee)} AEE</span>}
          </span>
          <div role="presentation" className="pointer-events-none absolute bottom-full left-0 z-10 mb-1 w-max max-w-[18rem] rounded-md border border-border bg-surface-raised px-3 py-2 text-xs text-content-secondary opacity-0 shadow-md transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
            <p className="font-semibold text-content-primary">{row.label} · {plural(row.split.total, one, many)}</p>
            {SITUATIONS.filter(item => row.split[item.key] > 0).map(item =>
              <p key={item.key} className="mt-0.5 flex items-center gap-1.5"><span aria-hidden className={`h-2 w-2 rounded-sm ${item.fill}`} />
                {item.label}: {integer.format(row.split[item.key])} ({percent(row.split[item.key], row.split.total)}%)</p>)}
            {row.detail && <p className="mt-0.5">{row.detail}</p>}
          </div>
        </div>
      </li>
    })}
  </ul>
}

function TableView({ caption, rows, firstColumn, extraLabel }: { caption: string; rows: BarRow[]; firstColumn: string; extraLabel?: string }) {
  const showVerify = rows.some(row => row.split.verificar > 0)
  return <details className="mt-4 text-sm">
    <summary className="cursor-pointer text-xs font-medium text-content-secondary underline">Ver em tabela</summary>
    <div className="mt-2 overflow-x-auto">
      <table className="w-full text-left text-xs tabular-nums">
        <caption className="sr-only">{caption}</caption>
        <thead className="text-content-muted"><tr>
          <th scope="col" className="py-1 pr-3 font-medium">{firstColumn}</th>
          <th scope="col" className="py-1 pr-3 text-right font-medium">AEE</th>
          <th scope="col" className="py-1 pr-3 text-right font-medium">Demais</th>
          {showVerify && <th scope="col" className="py-1 pr-3 text-right font-medium">A verificar</th>}
          <th scope="col" className="py-1 pr-3 text-right font-medium">Total</th>
          <th scope="col" className="py-1 pr-3 text-right font-medium">% AEE</th>
          {extraLabel && <th scope="col" className="py-1 text-right font-medium">{extraLabel}</th>}
        </tr></thead>
        <tbody className="divide-y divide-border text-content-primary">
          {rows.map(row => <tr key={row.key}>
            <th scope="row" className="py-1 pr-3 font-normal">{row.label}</th>
            <td className="py-1 pr-3 text-right">{row.split.aee}</td>
            <td className="py-1 pr-3 text-right">{row.split.comum}</td>
            {showVerify && <td className="py-1 pr-3 text-right">{row.split.verificar}</td>}
            <td className="py-1 pr-3 text-right font-semibold">{row.split.total}</td>
            <td className="py-1 pr-3 text-right">{percent(row.split.aee, row.split.total)}%</td>
            {extraLabel && <td className="py-1 text-right">{row.extra ?? '—'}</td>}
          </tr>)}
        </tbody>
      </table>
    </div>
  </details>
}

function ChartCard({ title, subtitle, legend, children }: { title: string; subtitle: string; legend: AeeSplit; children: ReactNode }) {
  const titleId = useId()
  return <section aria-labelledby={titleId} className="rounded-xl border border-border bg-surface p-5">
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 id={titleId} className="text-sm font-semibold text-content-primary">{title}</h3>
        <p className="mt-0.5 text-xs text-content-muted">{subtitle}</p>
      </div>
      <Legend split={legend} />
    </div>
    {children}
  </section>
}

// ---------------------------------------------------------------------------
// Tela
// ---------------------------------------------------------------------------

export default function RecoveryDashboard({ filters }: { filters: RecoveryDashboardFilters }) {
  const [entries, setEntries] = useState<RecoveryDashboardEntry[] | null>(null)
  const [generatedAt, setGeneratedAt] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch('/api/recovery/dashboard', { cache: 'no-store' })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error ?? 'Não foi possível montar o painel.')
      setEntries(body.entries)
      setGeneratedAt(body.generatedAt)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível montar o painel.')
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const summary = useMemo(() => entries ? summarizeRecoveryDashboard(filterRecoveryEntries(entries, filters)) : null, [entries, filters])
  // Comparativo ano a ano: o mesmo bimestre/semestre em cada ano letivo, com os
  // demais filtros. O filtro de ano não se aplica (senão não há o que comparar).
  const comparison = useMemo(() => {
    if (!entries) return null
    const scoped = filterRecoveryEntries(entries, filters, { ignorePeriod: true })
    const period = comparisonPeriod(scoped, filters)
    return { period, years: summarizeRecoveryYears(scoped, period) }
  }, [entries, filters])

  if (error && !summary) return <p className="rounded border border-status-danger-border bg-status-danger-surface p-4 text-sm text-status-danger-content">{error}</p>
  if (!summary) return <p className="rounded-xl border border-border bg-surface p-6 text-sm text-content-secondary">Montando o painel da recuperação…</p>

  const salaRows: BarRow[] = summary.salas.map(sala => ({ key: sala.key, label: sala.label, split: sala.students, detail: plural(sala.recoveries, 'recuperação', 'recuperações'), extra: sala.recoveries }))
  const subjectRows: BarRow[] = summary.subjects.map(subject => ({ key: subject.label, label: subject.label, split: subject.recoveries }))
  const loadRows: BarRow[] = summary.load.filter(bucket => bucket.students.total > 0)
    .map(bucket => ({ key: bucket.label, label: `${bucket.label} ${bucket.label === '1' ? 'disciplina' : 'disciplinas'}`, split: bucket.students }))
  const unidentified = summary.salas.filter(sala => !sala.identified).reduce((total, sala) => total + sala.students.total, 0)
  const yearRows: BarRow[] = (comparison?.years ?? []).map(year => ({ key: year.key, label: year.label, split: year.students, extra: year.recoveries.total,
    detail: `${plural(year.recoveries.total, 'recuperação', 'recuperações')}, ${percent(year.recoveries.aee, year.recoveries.total)}% delas de alunos do AEE` }))
  const comparisonPeriodInfo = comparison?.period
  const semesterBimesters = comparisonPeriodInfo?.semester === '1' ? '1º e 2º' : comparisonPeriodInfo?.semester === '2' ? '3º e 4º' : null
  const yearComparison = comparisonPeriodInfo && yearRows.length > 0 && <ChartCard title={`Comparativo ano a ano · ${comparisonPeriodInfo.label}`}
    subtitle={`O mesmo período em cada ano letivo${semesterBimesters ? ` (lotes do semestre e dos ${semesterBimesters} bimestres)` : ''}. Para trocar o período, use Bimestre ou Semestre nos filtros; o filtro de ano não se aplica aqui.`}
    legend={yearRows.reduce((total, row) => ({ aee: total.aee + row.split.aee, comum: total.comum + row.split.comum, verificar: total.verificar + row.split.verificar, total: total.total + row.split.total }), { aee: 0, comum: 0, verificar: 0, total: 0 })}>
    <SplitBars rows={yearRows} one="aluno" many="alunos" share highlight={new Set(filters.year ? [filters.year] : [])} />
    {yearRows.length === 1 && <p className="mt-3 text-xs text-content-muted">
      O {comparisonPeriodInfo.label} de {(comparison?.years[0].academicYear ?? 0) + 1} aparece aqui, ao lado do de {comparison?.years[0].academicYear}, quando houver lotes.
    </p>}
    <TableView caption={`Comparativo ano a ano, ${comparisonPeriodInfo.label}`} rows={yearRows} firstColumn="Período" extraLabel="Recuperações" />
  </ChartCard>

  return <div className={`space-y-5 transition-opacity ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
    {summary.students.total === 0
      ? <>
        <div className="rounded-xl border border-border bg-surface p-6 text-sm text-content-secondary">Nenhum aluno em recuperação com estes filtros.</div>
        {yearComparison}
      </>
      : <>
        <AeeHeadline {...summary} />

        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <KpiTile label="Alunos em recuperação" value={summary.students.total} detail="cada aluno conta uma vez" />
          <KpiTile label="Recuperações" value={summary.recoveries.total} detail="aluno × disciplina" />
          <KpiTile label="Salas" value={summary.identifiedSalas} detail={unidentified ? `+ ${plural(unidentified, 'aluno', 'alunos')} sem turma identificada` : 'com aluno em recuperação'} />
          <KpiTile label="Disciplinas" value={summary.subjects.length} detail="com aluno em recuperação" />
        </div>

        {yearComparison}

        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
          <ChartCard title="Alunos em recuperação por sala" subtitle="Cada aluno conta uma vez na sala dele." legend={summary.students}>
            <SplitBars rows={salaRows} one="aluno" many="alunos" />
            <TableView caption="Alunos em recuperação por sala" rows={salaRows} firstColumn="Sala"
              extraLabel="Recuperações" />
          </ChartCard>

          <div className="space-y-5">
            <ChartCard title="Recuperações por disciplina" subtitle="Alunos em recuperação em cada disciplina, da maior para a menor." legend={summary.recoveries}>
              <SplitBars rows={subjectRows} one="aluno" many="alunos" />
              <TableView caption="Recuperações por disciplina" rows={subjectRows} firstColumn="Disciplina" />
            </ChartCard>

            <ChartCard title="Em quantas disciplinas cada aluno está" subtitle="Mostra se a recuperação se concentra nos mesmos alunos." legend={summary.students}>
              <SplitBars rows={loadRows} one="aluno" many="alunos" />
              <TableView caption="Alunos por número de disciplinas em recuperação" rows={loadRows} firstColumn="Disciplinas" />
            </ChartCard>
          </div>
        </div>
      </>}

    <div className="flex flex-wrap items-start justify-between gap-3 text-xs text-content-muted">
      <ul className="max-w-3xl list-disc space-y-1 pl-4">
        <li>Recuperação = aluno × disciplina; o mesmo aluno em dois lotes da mesma disciplina (ex.: 4º bimestre e 2º semestre) conta uma vez.</li>
        <li>Filtro de bimestre mostra só os lotes daquele bimestre; o de semestre inclui também os lotes dos bimestres dele (2º semestre = 3º e 4º bimestres).</li>
        <li>AEE conforme o cadastro do Harmohub; aluno com prova adaptada já conta como AEE. A situação vale para todas as recuperações do aluno.</li>
        <li>A sala vem do nome da turma no Classroom; quando o nome não traz a letra, usamos a turma do mesmo aluno em outro lote.</li>
        <li>Não entram alunos removidos dos lotes{summary.withoutSkills ? ` nem ${plural(summary.withoutSkills, 'marcação', 'marcações')} sem habilidade abaixo de 60%` : ''}.</li>
      </ul>
      <div className="flex items-center gap-3">
        {generatedAt && <span>Atualizado às {new Date(generatedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>}
        <button type="button" onClick={() => void load()} disabled={loading}
          className="min-h-10 rounded-md border border-border px-3 text-xs font-medium text-content-primary hover:bg-surface-subtle disabled:opacity-60">
          {loading ? 'Atualizando…' : 'Atualizar'}
        </button>
      </div>
    </div>
    {error && <p className="text-xs text-status-danger-content">{error}</p>}
  </div>
}
