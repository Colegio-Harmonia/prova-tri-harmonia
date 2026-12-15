'use client'

// Arquivamento em lote de um ano letivo (só Coordenação/Direção). Arquiva as
// provas do ano; os resultados dos alunos continuam em todos os relatórios.

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'

type YearRow = { academicYear: number; active: number; archived: number; yearBatch: number }
type Preview = {
  academicYear: number
  /** Por que o ano ainda não pode ser arquivado (vigente ou futuro). */
  blockedReason: string | null
  toArchive: number
  kept: { inCorrection: number; activeRecovery: number }
  alreadyArchived: number
  byKind: Record<string, number>
  preservedResults: { corrections: number; reviewed: number }
  confirmationText: string
}

const KIND_LABELS: Record<string, string> = { prova: 'provas', atividade: 'atividades', reforco_enem: 'reforços ENEM', recuperacao: 'provas de recuperação' }
const buttonClass = 'min-h-10 rounded border border-border px-4 py-2 text-sm font-medium text-content-primary transition-colors hover:bg-surface-subtle disabled:opacity-60'
const primaryButtonClass = 'min-h-10 rounded bg-harmonia-green px-4 py-2 text-sm font-medium text-action-primary-foreground transition-colors hover:bg-action-primary-hover disabled:opacity-60'

async function readJson(response: Response) {
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(typeof body?.error === 'string' ? body.error : 'Não foi possível concluir a operação.')
  return body
}

/**
 * `defaultYear`: o último ano encerrado (o anterior ao vigente).
 * `refreshKey`: muda quando uma prova é arquivada ou restaurada na lista ao lado.
 * `onChanged`: avisa a lista depois de arquivar ou desfazer o ano.
 */
export default function AcademicYearArchivePanel({ defaultYear, refreshKey = 0, onChanged }: { defaultYear: number; refreshKey?: number; onChanged?: () => void }) {
  const [years, setYears] = useState<YearRow[]>([])
  const [year, setYear] = useState(defaultYear)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(async (academicYear: number) => {
    setError(null)
    setPreview(null)
    try {
      const body = await readJson(await fetch(`/api/admin/academic-year-archive?academicYear=${academicYear}`))
      setYears(body.years ?? [])
      setPreview(body.preview ?? null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível carregar a prévia.')
    }
  }, [])

  useEffect(() => { void load(year) }, [load, year, refreshKey])
  // Uma prova foi restaurada na lista: o aviso da última ação do painel já não vale.
  useEffect(() => { if (refreshKey > 0) setNotice(null) }, [refreshKey])

  const current = years.find((row) => row.academicYear === year)

  async function archive() {
    if (!preview) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const body = await readJson(await fetch('/api/admin/academic-year-archive', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ academicYear: year, confirmation }),
      }))
      setNotice(`${body.result.toArchive} prova(s) de ${year} arquivada(s). Os resultados dos alunos continuam nos relatórios.`)
      setConfirmation('')
      onChanged?.()
      await load(year)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível arquivar.')
    } finally {
      setBusy(false)
    }
  }

  async function restore() {
    if (!window.confirm(`Desfazer o arquivamento em lote de ${year}? As provas arquivadas uma a uma continuam arquivadas.`)) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const body = await readJson(await fetch('/api/admin/academic-year-archive', {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ academicYear: year }),
      }))
      setNotice(`${body.result.restored} prova(s) de ${year} voltaram para a lista ativa.`)
      onChanged?.()
      await load(year)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível desfazer.')
    } finally {
      setBusy(false)
    }
  }

  const kinds = preview ? Object.entries(preview.byKind).filter(([, count]) => count > 0) : []
  const kept = preview ? preview.kept.inCorrection + preview.kept.activeRecovery : 0

  return (
    <section aria-labelledby="arquivar-ano-titulo" className="rounded border border-border bg-surface p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="arquivar-ano-titulo" className="text-base font-semibold text-content-primary">Arquivar um ano letivo</h2>
          <p className="mt-1 max-w-2xl text-sm text-content-secondary">
            Tira as provas do ano da lista ativa de todos. Notas, notas TRI e o histórico de cada aluno não são arquivados: continuam em Desempenho, nos relatórios e na recuperação.
          </p>
        </div>
        <label className="text-sm text-content-secondary">
          <span className="mr-2">Ano letivo</span>
          <select value={year} onChange={(event) => { setYear(Number(event.target.value)); setConfirmation(''); setNotice(null) }} className="min-h-10 rounded border border-border bg-surface px-2 text-content-primary">
            {[...new Set([...years.map((row) => row.academicYear), defaultYear])].sort((a, b) => a - b).map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
        </label>
      </div>

      {error && <p role="alert" className="mt-3 rounded bg-status-danger-surface px-3 py-2 text-sm text-status-danger-content">{error}</p>}
      {notice && <p role="status" className="mt-3 rounded bg-status-success-surface px-3 py-2 text-sm text-status-success-content">{notice}</p>}

      {preview?.blockedReason && (
        <p role="status" className="mt-4 rounded bg-status-info-surface px-3 py-2 text-sm text-status-info-content">
          {preview.blockedReason}{' '}
          <Link href="/configuracoes" className="font-semibold underline">Abrir Configurações</Link>
        </p>
      )}

      {preview && !preview.blockedReason && (
        <div className="mt-4 space-y-3 text-sm text-content-primary">
          {preview.toArchive > 0 ? (
            <p>
              <strong>{preview.toArchive}</strong> serão arquivadas
              {kinds.length > 0 && <> ({kinds.map(([kind, count]) => `${count} ${KIND_LABELS[kind] ?? kind}`).join(', ')})</>}.
              {' '}Os {preview.preservedResults.corrections} resultados de alunos ligados a elas ({preview.preservedResults.reviewed} já revisados) continuam valendo.
            </p>
          ) : <p>Não há provas de {year} para arquivar agora.</p>}
          {kept > 0 && (
            <p className="rounded bg-status-warning-surface px-3 py-2 text-status-warning-content">
              Ficam na lista ativa porque ainda há trabalho nelas: {preview.kept.inCorrection} com correção em andamento
              {preview.kept.activeRecovery > 0 && <> e {preview.kept.activeRecovery} de lotes de recuperação ainda abertos</>}. Rode de novo quando terminarem.
            </p>
          )}
          {preview.alreadyArchived > 0 && <p className="text-content-secondary">{preview.alreadyArchived} já estavam arquivadas.</p>}

          {preview.toArchive > 0 && (
            <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); void archive() }}>
              <label className="text-sm text-content-secondary">
                <span className="block">Para confirmar, digite <strong className="text-content-primary">{preview.confirmationText}</strong></span>
                <input value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="off" className="mt-1 min-h-10 w-56 rounded border border-border bg-surface px-2 text-content-primary" />
              </label>
              <button type="submit" disabled={busy || confirmation.trim().toUpperCase() !== preview.confirmationText} className={primaryButtonClass}>
                {busy ? 'Arquivando…' : `Arquivar provas de ${year}`}
              </button>
            </form>
          )}
        </div>
      )}

      {current && current.yearBatch > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-border pt-3 text-sm text-content-secondary">
          <span>{current.yearBatch} prova(s) de {year} foram arquivadas em lote.</span>
          <button type="button" onClick={() => void restore()} disabled={busy} className={buttonClass}>Desfazer arquivamento do ano</button>
        </div>
      )}
    </section>
  )
}
