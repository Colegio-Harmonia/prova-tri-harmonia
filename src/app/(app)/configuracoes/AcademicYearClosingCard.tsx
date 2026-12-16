'use client'

// Encerrar o ano letivo (só Direção): arquiva as provas do ano vigente e grava
// o ano seguinte como vigente, num passo só. Os resultados dos alunos não mudam.
// Depois, quando a recuperação do ano encerrado termina, o mesmo cartão arquiva
// os lotes e as provas de recuperação de uma vez (e desfaz).

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { type FormEvent, useCallback, useEffect, useState } from 'react'
import { apiRequest } from '@/lib/api/client'
import type { AcademicYearClosingState } from '@/lib/exams/academicYearClosing'
import { sameConfirmation } from '@/lib/exams/recoveryConfirmation'
import { announceAcademicYearChange, onAcademicYearChange } from '@/lib/settings/academicYearEvents'

const KIND_LABELS: Record<string, [string, string]> = { prova: ['prova', 'provas'], atividade: ['atividade', 'atividades'], reforco_enem: ['reforço ENEM', 'reforços ENEM'], recuperacao: ['prova de recuperação', 'provas de recuperação'] }
const ROUND_STATUS_LABELS: Record<string, [string, string]> = { aberto: ['aberto', 'abertos'], em_aprovacao: ['em aprovação', 'em aprovação'], aprovado: ['aprovado', 'aprovados'], impresso: ['impresso', 'impressos'] }
const buttonClass = 'min-h-11 rounded-md border border-border px-4 py-2 text-sm font-medium text-content-primary transition-colors hover:bg-surface-subtle disabled:opacity-60'
const primaryButtonClass = 'min-h-11 rounded-md bg-action-primary px-4 py-2 text-sm font-semibold text-action-primary-foreground disabled:opacity-50'
const ENDPOINT = '/api/admin/academic-year-closing'

const number = (value: number) => value.toLocaleString('pt-BR')
/** "1 prova", "2 provas", "1.300 provas". */
const count = (value: number, [one, many]: [string, string]) => `${number(value)} ${value === 1 ? one : many}`
const date = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })

export default function AcademicYearClosingCard() {
  const router = useRouter()
  const [state, setState] = useState<AcademicYearClosingState | null>(null)
  const [confirmation, setConfirmation] = useState('')
  const [recoveryConfirmation, setRecoveryConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    try {
      setState(await apiRequest<AcademicYearClosingState>(ENDPOINT, { cache: 'no-store' }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível carregar a prévia do encerramento.')
    }
  }, [])

  useEffect(() => { void load() }, [load])

  // O ano vigente salvo no formulário ao lado muda o ano a encerrar: recarrega.
  useEffect(() => onAcademicYearChange((change) => {
    if (change.source === 'encerramento') return
    setConfirmation('')
    setNotice('')
    setError('')
    void load()
  }), [load])

  async function send(body: object) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const data = await apiRequest<{ result: { academicYear: number; currentAcademicYear: number; archived?: number; restored?: number; rounds?: number; exams?: number } }>(ENDPOINT, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      return data.result
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível concluir. Nada foi alterado.')
      // A prévia pode estar velha (ano trocado em outra aba): mostra o estado atual.
      setConfirmation('')
      setRecoveryConfirmation('')
      await load()
      return null
    } finally {
      setBusy(false)
    }
  }

  async function close(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!state) return
    const result = await send({ action: 'encerrar', academicYear: state.closing.academicYear, confirmation })
    if (!result) return
    setConfirmation('')
    const archived = result.archived ?? 0
    setNotice(`${result.academicYear} encerrado. ${result.currentAcademicYear} é o ano letivo vigente, e ${archived === 1 ? '1 item foi' : `${number(archived)} itens foram`} para Arquivadas.`)
    announceAcademicYearChange({ year: result.currentAcademicYear, source: 'encerramento' })
    await load()
    router.refresh()
  }

  async function reopen() {
    if (!state?.reopen) return
    const year = state.reopen.academicYear
    if (!window.confirm(`Reabrir ${year}? ${year} volta a ser o ano letivo vigente e as provas arquivadas pelo encerramento voltam à visão ativa. As provas arquivadas uma a uma continuam arquivadas.`)) return
    const result = await send({ action: 'reabrir', academicYear: year })
    if (!result) return
    const restored = result.restored ?? 0
    setNotice(`${result.academicYear} reaberto: é de novo o ano letivo vigente, e ${restored === 1 ? '1 item voltou' : `${number(restored)} itens voltaram`} à visão ativa.`)
    announceAcademicYearChange({ year: result.currentAcademicYear, source: 'encerramento' })
    await load()
    router.refresh()
  }

  async function archiveRecovery(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!state?.recovery) return
    const result = await send({ action: 'arquivar_recuperacao', academicYear: state.recovery.academicYear, confirmation: recoveryConfirmation })
    if (!result) return
    setRecoveryConfirmation('')
    setNotice(`Recuperação de ${result.academicYear} arquivada: ${count(result.rounds ?? 0, ['lote', 'lotes'])} e ${count(result.exams ?? 0, ['prova', 'provas'])} saíram da visão ativa. As notas continuam no histórico dos alunos e no boletim do Hub.`)
    await load()
    router.refresh()
  }

  async function restoreRecovery() {
    if (!state?.recovery?.archived) return
    const year = state.recovery.academicYear
    if (!window.confirm(`Desarquivar a recuperação de ${year}? Os lotes e as provas arquivados por este botão voltam à visão ativa.`)) return
    const result = await send({ action: 'desarquivar_recuperacao', academicYear: year })
    if (!result) return
    setNotice(`Recuperação de ${result.academicYear} desarquivada: ${count(result.rounds ?? 0, ['lote', 'lotes'])} e ${count(result.exams ?? 0, ['prova', 'provas'])} voltaram à visão ativa.`)
    await load()
    router.refresh()
  }

  const closing = state?.closing
  const recovery = state?.recovery ?? null
  const recoveryRounds = recovery ? Object.entries(recovery.roundsByStatus).filter(([, total]) => total > 0) : []
  const kinds = closing ? Object.entries(closing.byKind).filter(([, count]) => (count ?? 0) > 0) : []
  const rounds = closing ? Object.entries(closing.activeRecovery.roundsByStatus).filter(([, count]) => count > 0) : []

  return (
    <section className="max-w-2xl rounded-lg border border-border bg-surface p-5 sm:p-6" aria-labelledby="closing-title" aria-busy={busy || !state}>
      <h2 id="closing-title" className="text-lg font-semibold text-content-primary">
        {closing ? `Encerrar o ano letivo ${closing.academicYear}` : 'Encerrar o ano letivo'}
      </h2>
      <p className="mt-2 text-sm text-content-secondary">
        Só a Direção vê este cartão. Num passo só, as provas, atividades e reforços do ano vão para Arquivadas e o ano seguinte vira o vigente.
        Notas, notas TRI e o histórico dos alunos não mudam: continuam no Desempenho, nos relatórios e na recuperação.
      </p>

      {error && <p role="alert" className="mt-3 rounded bg-status-danger-surface px-3 py-2 text-sm text-status-danger-content">{error}</p>}
      {notice && <p role="status" className="mt-3 rounded bg-status-success-surface px-3 py-2 text-sm text-status-success-content">{notice}</p>}
      {!state && !error && <p className="mt-4 text-sm text-content-muted">Carregando a prévia…</p>}

      {closing?.blockedReason && (
        <p className="mt-4 rounded bg-status-info-surface px-3 py-2 text-sm text-status-info-content">{closing.blockedReason}</p>
      )}

      {closing && !closing.blockedReason && (
        <div className="mt-4 space-y-3 text-sm text-content-primary">
          <p>
            {closing.toArchive > 0 ? <>
              <strong>{number(closing.toArchive)}</strong> {closing.toArchive === 1 ? 'item' : 'itens'} de {closing.academicYear} {closing.toArchive === 1 ? 'vai' : 'vão'} para Arquivadas
              {kinds.length > 0 && <> ({kinds.map(([kind, total]) => count(total ?? 0, KIND_LABELS[kind] ?? [kind, kind])).join(', ')})</>}.
            </> : <>Não há itens de {closing.academicYear} na visão ativa para arquivar.</>}
            {' '}<strong>{closing.nextAcademicYear}</strong> passa a ser o ano letivo vigente.
          </p>
          {closing.inCorrection.exams > 0 && (
            <p className="rounded bg-status-warning-surface px-3 py-2 text-status-warning-content">
              {closing.inCorrection.exams === 1 ? '1 desses itens ainda tem' : `${number(closing.inCorrection.exams)} desses itens ainda têm`} correção em andamento ({count(closing.inCorrection.pendingCorrections, ['correção pendente', 'correções pendentes'])} de alunos presentes).
              Vão para Arquivadas assim mesmo e ficam só para leitura; dá para restaurar uma a uma em Arquivadas.
            </p>
          )}
          {closing.activeRecovery.rounds > 0 && (
            <p className="rounded bg-status-warning-surface px-3 py-2 text-status-warning-content">
              Ficam de fora {count(closing.activeRecovery.exams, ['prova de recuperação', 'provas de recuperação'])}, de {count(closing.activeRecovery.rounds, ['lote ainda não arquivado', 'lotes ainda não arquivados'])}
              {rounds.length > 0 && <> ({rounds.map(([status, total]) => count(total, ROUND_STATUS_LABELS[status] ?? [status, status])).join(', ')})</>}.
              Elas continuam ativas na <Link href="/recuperacao" className="font-semibold underline">Recuperação</Link> para terminar a correção.
              Quando a recuperação acabar, este cartão oferece arquivar a recuperação de {closing.academicYear} de uma vez.
            </p>
          )}
          <p className="text-content-secondary">
            {closing.nextYearPlans > 0
              ? <>{closing.nextYearPlans === 1 ? 'Há 1 planejamento' : `Há ${number(closing.nextYearPlans)} planejamentos`} de {closing.nextAcademicYear} {closing.nextYearPlans === 1 ? 'cadastrado' : 'cadastrados'}.</>
              : <>Ainda não há planejamento de {closing.nextAcademicYear}: provas novas de {closing.nextAcademicYear} precisam dele.</>}
            {' '}{closing.preservedResults.corrections === 1 ? 'O resultado de aluno ligado' : `Os ${number(closing.preservedResults.corrections)} resultados de alunos ligados`} aos itens arquivados {closing.preservedResults.corrections === 1 ? 'continua' : 'continuam'} valendo.
            {' '}A tela de Turmas só mostra turmas ativas do Classroom: arquivar as turmas lá não apaga nada aqui.
          </p>

          <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => void close(event)}>
            <label className="text-sm text-content-secondary">
              <span className="block">Para confirmar, digite <strong className="text-content-primary">{closing.confirmationText}</strong></span>
              <input value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="off" disabled={busy}
                className="mt-1 min-h-11 w-56 rounded-md border border-border bg-canvas px-3 text-content-primary" />
            </label>
            <button type="submit" disabled={busy || confirmation.trim().toUpperCase() !== closing.confirmationText} className={primaryButtonClass}>
              {busy ? 'Encerrando…' : `Encerrar ${closing.academicYear}`}
            </button>
          </form>
        </div>
      )}

      {state?.reopen && (
        <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-border pt-4 text-sm text-content-secondary">
          <span>
            {state.reopen.academicYear} foi encerrado em {date(state.reopen.closedAt)}{state.reopen.closedBy ? ` por ${state.reopen.closedBy}` : ''}.
            {state.reopen.blockedReason && <> {state.reopen.blockedReason}</>}
          </span>
          {!state.reopen.blockedReason && (
            <button type="button" onClick={() => void reopen()} disabled={busy} className={buttonClass}>Reabrir {state.reopen.academicYear}</button>
          )}
        </div>
      )}

      {recovery && (
        <div className="mt-5 space-y-3 border-t border-border pt-4 text-sm text-content-primary">
          <h3 className="font-semibold">Recuperação de {recovery.academicYear}</h3>
          {recovery.rounds > 0 && <>
            <p>
              {recovery.rounds === 1 ? '1 lote de recuperação continua ativo' : `${number(recovery.rounds)} lotes de recuperação continuam ativos`}
              {recoveryRounds.length > 0 && <> ({recoveryRounds.map(([status, total]) => count(total, ROUND_STATUS_LABELS[status] ?? [status, status])).join(', ')})</>},
              com {count(recovery.exams, ['prova', 'provas'])}. Arquivar tira os lotes da tela de Recuperação e manda as provas para Arquivadas, só para consulta.
            </p>
            {recovery.pendingCorrections > 0 && (
              <p className="rounded bg-status-warning-surface px-3 py-2 text-status-warning-content">
                {count(recovery.pendingCorrections, ['correção pendente', 'correções pendentes'])} de alunos presentes {recovery.pendingCorrections === 1 ? 'fica' : 'ficam'} como {recovery.pendingCorrections === 1 ? 'está' : 'estão'}, sem nota. Dá para desarquivar depois, se precisar corrigir.
              </p>
            )}
            <p className="text-content-secondary">
              Nenhum resultado muda: as notas de recuperação já corrigidas continuam no histórico dos alunos, nos relatórios e no boletim do Hub.
            </p>
            {recovery.blockedReason
              ? <p className="rounded bg-status-info-surface px-3 py-2 text-status-info-content">{recovery.blockedReason}</p>
              : (
                <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => void archiveRecovery(event)}>
                  <label className="text-sm text-content-secondary">
                    <span className="block">Para confirmar, digite <strong className="text-content-primary">{recovery.confirmationText}</strong></span>
                    <input value={recoveryConfirmation} onChange={(event) => setRecoveryConfirmation(event.target.value)} autoComplete="off" disabled={busy}
                      aria-label={`Confirmação: ${recovery.confirmationText}`}
                      className="mt-1 min-h-11 w-72 rounded-md border border-border bg-canvas px-3 text-content-primary" />
                  </label>
                  <button type="submit" disabled={busy || !sameConfirmation(recoveryConfirmation, recovery.confirmationText)} className={primaryButtonClass}>
                    {busy ? 'Arquivando…' : `Arquivar a recuperação de ${recovery.academicYear}`}
                  </button>
                </form>
              )}
          </>}
          {recovery.archived && (
            <div className="flex flex-wrap items-center gap-3 text-content-secondary">
              <span>
                A recuperação de {recovery.academicYear} foi arquivada em {date(recovery.archived.archivedAt)}{recovery.archived.archivedBy ? ` por ${recovery.archived.archivedBy}` : ''}
                {' '}({count(recovery.archived.rounds, ['lote', 'lotes'])}, {count(recovery.archived.exams, ['prova', 'provas'])}).
              </span>
              <button type="button" onClick={() => void restoreRecovery()} disabled={busy} className={buttonClass}>Desarquivar a recuperação de {recovery.academicYear}</button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
