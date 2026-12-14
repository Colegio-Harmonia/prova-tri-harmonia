'use client'

import { useState, useTransition, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import {
  SOLO_EXPECTED_LEVELS, SOLO_LEVEL_LABELS, SOLO_OBSERVED_LEVELS,
  soloReviewDecisionSchema, soloSuggestionBatchSize, type SoloReviewFilters, type SoloReviewKind,
} from '@/lib/pedagogical/soloReviewTypes'
import { requestSoloSuggestions, submitSoloReview } from './actions'

type ReviewTarget =
  | { kind: 'questoes'; examId: number; questionNumber: number }
  | { kind: SoloReviewKind; classificationId: number; category: string }
type Action = 'classificar' | 'aprovar' | 'ajustar' | 'rejeitar'

const buttonClass = 'min-h-10 rounded border border-border px-3 py-2 text-sm font-medium text-content-primary hover:bg-surface-subtle disabled:opacity-50'
const primaryButtonClass = 'min-h-10 rounded bg-harmonia-green px-3 py-2 text-sm font-semibold text-action-primary-foreground disabled:opacity-50'

export function SoloReviewActions({ target, filters }: { target: ReviewTarget; filters: SoloReviewFilters }) {
  const router = useRouter()
  const [mode, setMode] = useState<'ajustar' | 'rejeitar' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [pending, startTransition] = useTransition()

  function send(action: Action, data?: FormData) {
    setError(null)
    const details = { category: data?.get('category'), reason: data?.get('reason') }
    const decision = soloReviewDecisionSchema.safeParse({
      action, classificationKind: target.kind, ...target, ...details,
    })
    if (!decision.success) {
      setError(action === 'rejeitar' ? 'Informe o motivo da rejeição.' : 'Escolha um nível e informe a justificativa.')
      return
    }
    startTransition(async () => {
      try {
        const result = await submitSoloReview(filters, decision.data)
        if (result.error) {
          setError(result.error)
          return
        }
        setSaved(true)
        router.refresh()
      } catch {
        setError('Não foi possível registrar a revisão. Atualize a página antes de tentar novamente.')
      }
    })
  }

  const hasSuggestion = 'classificationId' in target
  const action = hasSuggestion ? mode : 'classificar'
  const levels = target.kind === 'questoes'
    ? SOLO_EXPECTED_LEVELS
    : SOLO_OBSERVED_LEVELS

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (action) send(action, new FormData(event.currentTarget))
  }

  if (saved) return <p role="status" className="text-sm text-status-success-content">Revisão registrada.</p>

  return (
    <div className="space-y-3 border-t border-border pt-4">
      {hasSuggestion && !mode && (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={pending} className={primaryButtonClass} onClick={() => send('aprovar')}>Aprovar sugestão</button>
          <button type="button" disabled={pending} className={buttonClass} onClick={() => { setError(null); setMode('ajustar') }}>Ajustar nível</button>
          <button type="button" disabled={pending} className={buttonClass} onClick={() => { setError(null); setMode('rejeitar') }}>Rejeitar sugestão</button>
        </div>
      )}

      {action && (
        <form onSubmit={submit} key={action} className="space-y-3">
          {action !== 'rejeitar' && (
            <label className="block max-w-sm space-y-1 text-sm font-medium">
              <span>{action === 'classificar' ? 'Nível SOLO esperado' : 'Novo nível SOLO'}</span>
              <select name="category" required defaultValue="" className="block min-h-10 w-full rounded border border-border bg-canvas px-3">
                <option value="" disabled>Selecione um nível</option>
                {levels.filter((level) => !hasSuggestion || level !== target.category).map((level) => (
                  <option value={level} key={level}>{SOLO_LEVEL_LABELS[level]}</option>
                ))}
              </select>
            </label>
          )}
          <label className="block space-y-1 text-sm font-medium">
            <span>{action === 'rejeitar' ? 'Motivo da rejeição' : 'Justificativa pedagógica'}</span>
            <textarea name="reason" required rows={2} maxLength={1200} className="block w-full rounded border border-border bg-canvas p-2" />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={pending} className={action === 'rejeitar' ? buttonClass : primaryButtonClass}>
              {action === 'rejeitar' ? 'Confirmar rejeição' : action === 'ajustar' ? 'Salvar e aprovar ajuste' : 'Salvar classificação'}
            </button>
            {mode && <button type="button" disabled={pending} className={buttonClass} onClick={() => { setError(null); setMode(null) }}>Cancelar</button>}
          </div>
        </form>
      )}

      {pending && <p role="status" className="text-sm text-content-secondary">Registrando revisão…</p>}
      {error && <p role="alert" className="text-sm text-status-danger-content">{error}</p>}
    </div>
  )
}

export function SoloSuggestionBatchButton({ examId, filters, disabled }: { examId: number; filters: SoloReviewFilters; disabled: boolean }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null)

  function request() {
    setFeedback(null)
    startTransition(async () => {
      try {
        const result = await requestSoloSuggestions(filters, examId)
        if (result.error !== null) {
          setFeedback({ text: result.error, error: true })
          return
        }
        const saved = result.saved ?? 0
        const withoutEvidence = result.withoutEvidence ?? 0
        const text = saved
          ? `${saved} ${saved === 1 ? 'sugestão disponível' : 'sugestões disponíveis'} para revisão.`
          : 'Nenhuma nova sugestão foi registrada.'
        const skipped = withoutEvidence ? ` Questões sem evidência textual suficiente: ${withoutEvidence}.` : ''
        setFeedback({ text: text + skipped, error: false })
        router.refresh()
      } catch {
        setFeedback({ text: 'A geração foi interrompida. Atualize a página para conferir o resultado.', error: true })
      }
    })
  }

  return (
    <div className="space-y-1">
      {(pending || !disabled) && (
        <>
          <button type="button" onClick={request} disabled={pending} className={buttonClass}>
            {pending ? 'Gerando sugestões…' : 'Sugerir SOLO com IA'}
          </button>
          <p className="text-xs text-content-secondary">Até {soloSuggestionBatchSize} questões sem classificação por vez, nesta prova e no recorte atual.</p>
        </>
      )}
      {feedback && <p role={feedback.error ? 'alert' : 'status'} className={feedback.error ? 'text-sm text-status-danger-content' : 'text-sm text-content-secondary'}>{feedback.text}</p>}
    </div>
  )
}
