'use client'

import QuestionAlternativePreview from '../../gerar/[examId]/revisar/QuestionAlternativePreview'

import { AlignLeft, ImagePlus, ListChecks, SlidersHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useEffect, useRef, useState } from 'react'
import type { ExamQuestion } from '@/lib/gemini/examSchema'
import type { AeeAction } from '@/lib/recovery/aeeService'
import { RECOVERY_AEE_TITLE, pendingRecoveryProposals, type RecoveryAeeState } from '@/lib/recovery/aeeState'
import { AcervoText } from '@/components/ui/AcervoText'
import { hasOnlyInlineAcervoMedia } from '@/lib/exams/acervoMedia'
import { questionInepLabel } from '@/lib/exams/questionInepLabel'
import { isOriginalBankImage, questionProvenanceTags } from '@/lib/exams/questionOrigin'
import { questionImageUrl } from '@/lib/images/questionImageUrl'


type View = { original: ExamQuestion[]; state: RecoveryAeeState | null }
const button = 'rounded-md border border-border px-3 py-2 text-sm font-medium hover:bg-surface-subtle disabled:opacity-50'

const revisionOptions = [
  { value: 'geral', title: 'Revisão geral', detail: 'Descreva os ajustes na questão.', Icon: SlidersHorizontal },
  { value: 'enunciado', title: 'Somente o enunciado', detail: 'Reescreva o comando da questão.', Icon: AlignLeft },
  { value: 'alternativas', title: 'Somente as alternativas', detail: 'Ajuste as opções de resposta.', Icon: ListChecks },
  { value: 'imagem', title: 'Imagem de apoio', detail: 'Adicione uma ilustração à questão.', Icon: ImagePlus },
] as const
type RevisionOption = typeof revisionOptions[number]['value']

function IndicadoresQuestao({ question: q }: { question: ExamQuestion }) {
  const origin = q.source === 'acervo' ? q.acervoRef?.origin || 'Acervo'
    : q.source === 'enem_bank' ? 'ENEM' : 'IA'
  const chip = 'rounded bg-surface-subtle px-2 py-0.5 text-content-secondary'
  return <>
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <h4 className="rounded-full bg-harmonia-green px-2.5 py-1 font-semibold text-action-primary-foreground">Questão {q.number}</h4>
      <span className="rounded bg-status-info-surface px-2 py-0.5 font-medium text-status-info-content">{origin} (Adaptado)</span>
      {questionProvenanceTags(q).map(label => <span key={label} className={chip}>{label}</span>)}
      <span className={chip}>{q.type}</span>
      <span className={chip}>{q.bnccCodes?.length ? `BNCC: ${q.bnccCodes.join(', ')}` : 'BNCC não mapeada'}</span>
      {q.bloomLevel && <span className={chip}>Bloom: {q.bloomLevel}</span>}
      {q.saeb && <span className={chip}>{questionInepLabel(q)}</span>}
    </div>
    {q.acervoFallbackReason && <p className="text-xs text-content-secondary">{q.acervoFallbackReason}</p>}
    {q.plannedEnemSkill && <p className="text-xs text-content-secondary">Alvo do planejamento: <strong>{q.plannedEnemSkill.code}</strong> — {q.plannedEnemSkill.description}</p>}
    {q.planningAlignment && <p className="text-xs text-content-secondary">
      Aderência conferida na geração: <strong>{q.planningAlignment.status === 'aligned' ? 'compatível' : q.planningAlignment.status === 'partial' ? 'parcial — conferir' : q.planningAlignment.status === 'misaligned' ? 'divergente — conferir' : 'pendente'}</strong>. {q.planningAlignment.evidence}
    </p>}
  </>
}

function Questao({ question: q, examId, changedChoices }: { question: ExamQuestion; examId: number; changedChoices?: Set<string> }) {
  return <div className="min-w-0 space-y-3 whitespace-pre-wrap break-words">
    {q.supportText && <p className="text-content-secondary"><AcervoText text={q.supportText} examId={examId} /></p>}
    <p className="font-medium"><AcervoText text={q.statement} parts={q.acervoInlineContent?.statement} examId={examId} /></p>
    {q.image && !(isOriginalBankImage(q) && hasOnlyInlineAcervoMedia(q)) && <img src={questionImageUrl(examId, q.image.driveFileId)} alt="Imagem da questão" className="max-h-80 max-w-full object-contain" />}
    {q.alternatives?.map(alt => <div key={alt.letter} className={`${alt.letter === q.correctLetter ? 'font-medium text-harmonia-green' : ''} ${changedChoices?.has(alt.letter) ? 'rounded border border-status-warning-border bg-status-warning-surface p-2' : ''}`}>
      {alt.letter}) {alt.image ? <img src={questionImageUrl(examId, alt.image.driveFileId)} alt={`Alternativa ${alt.letter}`} className="inline-block max-h-48 max-w-full" />
        : <AcervoText text={alt.text} parts={q.acervoInlineContent?.alternatives?.[alt.letter]} examId={examId} />}
      {changedChoices?.has(alt.letter) && <span className="ml-2 text-xs font-medium text-status-warning-content">Texto alterado</span>}
    </div>)}
    {q.type === 'objetiva' && q.correctLetter && <p className="text-sm text-content-secondary"><strong>Gabarito:</strong> {q.correctLetter}</p>}
    {q.type === 'descritiva' && q.expectedAnswer && <p className="text-content-secondary"><strong>Resposta esperada:</strong> <AcervoText text={q.expectedAnswer} examId={examId} /></p>}
    {q.type === 'descritiva' && q.gradingCriteria && <p className="text-content-secondary"><strong>Critérios de correção:</strong> <AcervoText text={q.gradingCriteria} examId={examId} /></p>}
  </div>
}

function Comparison({ examId, original, adapted, onClose }: { examId: number; original: ExamQuestion; adapted: ExamQuestion; onClose: () => void }) {
  const changedChoices = new Set(adapted.alternatives?.filter(alt =>
    original.alternatives?.find(source => source.letter === alt.letter)?.text !== alt.text,
  ).map(alt => alt.letter))
  const removedChoices = original.alternatives?.filter(alt =>
    !adapted.alternatives?.some(option => option.letter === alt.letter),
  ).map(alt => alt.letter)
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const dialog = ref.current!; dialog.showModal(); return () => dialog.close() }, [])
  return <dialog ref={ref} aria-labelledby="compare-title" onCancel={onClose}
    className="m-auto max-h-[90dvh] w-[96vw] max-w-6xl overflow-auto rounded-xl border border-border bg-surface p-0 text-content-primary backdrop:bg-content-primary/50">
    <header className="sticky top-0 z-10 flex items-center justify-between border-b border-border bg-surface px-4 py-3">
      <h2 id="compare-title" className="font-semibold">Comparar questão {original.number}</h2>
      <button autoFocus type="button" className={button} onClick={onClose}>Fechar</button>
    </header>
    <div className="grid grid-cols-2 divide-x divide-border">
      <section className="min-w-0">
        <h3 className="border-b border-status-info-border bg-status-info-surface px-3 py-2 font-semibold text-status-info-content sm:px-5">Original</h3>
        <div className="p-3 sm:p-5"><Questao question={original} examId={examId} changedChoices={changedChoices} /></div>
      </section>
      <section className="min-w-0">
        <h3 className="border-b border-status-success-border bg-status-success-surface px-3 py-2 font-semibold text-status-success-content sm:px-5">Adaptada</h3>
        <div className="p-3 sm:p-5"><Questao question={adapted} examId={examId} changedChoices={changedChoices} />
          {!!removedChoices?.length && <p className="mt-3 text-status-warning-content">Alternativas removidas: {removedChoices.join(', ')}</p>}</div>
      </section>
    </div>
  </dialog>
}

export default function RecoveryAeeReview({ endpoint, studentName, editable, canApprove, examId }: {
  endpoint: string; studentName: string; editable: boolean; canApprove: boolean; examId: number
}) {
  const opener = useRef<HTMLButtonElement | null>(null)
  const [compare, setCompare] = useState<ExamQuestion | null>(null)
  const [view, setView] = useState<View | null>(null)
  const [comment, setComment] = useState('')
  const [revisionOption, setRevisionOption] = useState<RevisionOption>('geral')
  const [question, setQuestion] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [formError, setFormError] = useState('')
  const [alternative, setAlternative] = useState<{ number: number; source: 'ia' | 'acervo' } | null>(null)
  const [alternativeError, setAlternativeError] = useState<{ number: number; message: string } | null>(null)

  useEffect(() => {
    let active = true
    fetch(endpoint, { cache: 'no-store' }).then(async response => {
      const body = await response.json()
      if (!response.ok) throw new Error(body.error)
      if (active) setView(body)
    }).catch(err => { if (active) setError(err.message) })
    return () => { active = false }
  }, [endpoint])

  async function act(input: AeeAction) {
    setBusy(true)
    if (input.action === 'propor_substituta') {
      setAlternative({ number: input.number, source: input.source })
      setAlternativeError(null)
    }
    setError('')
    setFormError('')
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error ?? 'Não foi possível salvar a adaptação.')
      setView(body)
      setQuestion(null)
      setComment('')

    } catch (err) {
      const message = err instanceof Error ? err.message : 'Não foi possível salvar a adaptação.'
      if (input.action === 'readaptar') setFormError(message)
      else if (input.action === 'propor_substituta') setAlternativeError({ number: input.number, message })
      else setError(message)
    } finally {
      setBusy(false)
      setAlternative(null)
    }
  }

  const state = view?.state
  const pending = pendingRecoveryProposals(state)
  return <div className="w-full space-y-6 text-sm">
    <div className="rounded border border-status-info-border bg-status-info-surface p-4">
      <h3 className="font-semibold">{RECOVERY_AEE_TITLE}</h3>
      <p className="text-content-secondary">{studentName}</p>
      {state?.approved && !pending.length && <p className="text-status-success-content">Adaptação aprovada pelo professor</p>}
    </div>
    {!view && !error && <p role="status">Carregando prova adaptada…</p>}
    {view && !view.state && <p role="status">A adaptação desta versão está pendente.</p>}
    {error && <p role="alert" className="text-status-danger-content">{error}</p>}
    {busy && question === null && <p role="status">Processando a adaptação…</p>}
    {state?.items.map(item => {
      const number = item.question.number
      const original = view?.original.find(source => source.number === number)
      const proposal = pending.find(proposta => proposta.question.number === number)
      return <article id={`questao-aee-${number}`} key={number} className="scroll-mt-5 space-y-3 rounded-xl border border-border border-l-4 border-l-harmonia-green bg-surface p-5 shadow-sm">
        <IndicadoresQuestao question={original ?? item.question} />
        <Questao examId={examId} question={item.question} />
        <p><strong>O que foi adaptado</strong> · {item.notes}</p>
        {!editable && <QuestionAlternativePreview examId={examId} question={original ?? item.question} />}
        {editable && !proposal && <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" disabled={busy} loading={alternative?.number === number && alternative.source === 'ia'} loadingLabel="Gerando e adaptando…" onClick={() => void act({ action: 'propor_substituta', number, version: state.version, source: 'ia' })}>Gerar outra com IA</Button>
          {(original ?? item.question).bnccCodes?.some(code => code.trim()) && <Button size="sm" variant="secondary" disabled={busy} loading={alternative?.number === number && alternative.source === 'acervo'} loadingLabel="Buscando e adaptando…" onClick={() => void act({ action: 'propor_substituta', number, version: state.version, source: 'acervo' })}>Buscar outra no banco</Button>}
        </div>}
        {alternativeError?.number === number && <p role="alert" className="text-status-danger-content">{alternativeError.message}</p>}
        {original && <button type="button" className={button} aria-haspopup="dialog" onClick={event => { opener.current = event.currentTarget; setCompare(item.question) }}>Mostrar original</button>}
        {original && compare?.number === number && <Comparison examId={examId} original={original} adapted={compare} onClose={() => { setCompare(null); requestAnimationFrame(() => opener.current?.focus()) }} />}
        {editable && !proposal && question !== number && <Button variant="secondary" size="sm" disabled={busy}
          onClick={() => { setQuestion(number); setComment(''); setRevisionOption('geral'); setFormError('') }}>Pedir nova adaptação</Button>}
        {editable && !proposal && question === number && <form
          className="overflow-hidden rounded-xl border border-border bg-surface-subtle shadow-sm"
          onSubmit={event => {
            event.preventDefault()
            const incluirImagem = revisionOption === 'imagem'
            const foco = revisionOption === 'enunciado' || revisionOption === 'alternativas' ? revisionOption : undefined
            void act({ action: 'readaptar', number, comentario: comment.trim() || 'Incluir imagem de apoio.', incluirImagem, foco, version: state.version })
          }}>
          <div className="border-b border-border bg-surface px-4 py-3 sm:px-5">
            <h5 className="font-semibold text-content-primary">Nova adaptação</h5>
          </div>
          <div className="space-y-4 p-4 sm:p-5">
            <fieldset disabled={busy}>
              <legend className="mb-2.5 font-medium text-content-primary">Parte da questão</legend>
              <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
                {revisionOptions.filter(option => option.value !== 'alternativas' || item.question.type === 'objetiva')
                  .map(({ value, title, detail, Icon }) => (
                  <label key={value} className="relative block cursor-pointer">
                    <input className="peer sr-only" type="radio" name={`revision-${number}`} value={value}
                      checked={revisionOption === value} onChange={() => setRevisionOption(value)} />
                    <span className="flex h-full gap-3 rounded-lg border border-border bg-surface p-3 pr-8 text-content-primary transition-colors hover:border-border-strong peer-checked:border-harmonia-green peer-checked:bg-harmonia-green/10 peer-focus-visible:ring-2 peer-focus-visible:ring-harmonia-green">
                      <span className="self-start rounded-md bg-surface-subtle p-1.5 text-harmonia-green"><Icon size={17} aria-hidden="true" /></span>
                      <span><span className="block font-semibold">{title}</span><span className="mt-0.5 block text-xs leading-relaxed text-content-secondary">{detail}</span></span>
                    </span>
                    <span aria-hidden="true" className="absolute right-3 top-3.5 grid size-4 place-content-center rounded-full border border-border-strong peer-checked:border-harmonia-green peer-checked:after:size-2 peer-checked:after:rounded-full peer-checked:after:bg-harmonia-green" />
                  </label>
                  ))}
              </div>
            </fieldset>
            <label className="block font-medium text-content-primary">
              {revisionOption === 'imagem' ? 'Descrição da imagem (opcional)' : 'O que precisa mudar?'}
              <textarea className="mt-2 block min-h-24 w-full rounded-lg border border-border bg-surface px-3 py-2.5 font-normal text-content-primary outline-none placeholder:text-content-muted focus:border-harmonia-green focus:ring-1 focus:ring-harmonia-green"
                maxLength={1000} disabled={busy} required={revisionOption !== 'imagem'} value={comment}
                placeholder={revisionOption === 'imagem' ? 'Ex.: uma televisão antiga exibindo uma propaganda.'
                  : revisionOption === 'enunciado' ? 'Ex.: divida o comando em duas frases curtas.' : 'Descreva a mudança que você quer ver na proposta.'}
                onChange={event => setComment(event.target.value)} />
            </label>
            {formError && <p role="alert" className="rounded-md bg-status-danger-surface px-3 py-2 text-status-danger-content">{formError}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="quiet" size="sm" disabled={busy} onClick={() => setQuestion(null)}>Cancelar</Button>
              <Button type="submit" size="sm" loading={busy} loadingLabel="Gerando proposta…"
                disabled={revisionOption !== 'imagem' && !comment.trim()}>Enviar pedido</Button>
            </div>
          </div>
        </form>}
        {proposal && <div className="space-y-3 rounded border border-border bg-surface-subtle p-3">
          <h5 className="font-semibold">Nova versão proposta</h5>
          <Questao examId={examId} question={proposal.question} />
          <p>{proposal.notes}</p>
          {original && <button type="button" className={button} aria-haspopup="dialog"
            onClick={event => { opener.current = event.currentTarget; setCompare(proposal.question) }}>Comparar proposta com original</button>}
          {editable && <div className="flex flex-wrap gap-2">
            <button type="button" className={button} disabled={busy} onClick={() => void act({ action: 'aceitar', number, version: state.version })}>Usar nova versão</button>
            <button type="button" className={button} disabled={busy} onClick={() => void act({ action: 'descartar', number, version: state.version })}>Manter versão anterior</button>
          </div>}
        </div>}
      </article>
    })}
    {editable && state && pending.length > 0 && <div className="rounded-lg border border-status-warning-border bg-status-warning-surface p-4 text-status-warning-content">
      <p className="font-semibold">Revise as propostas antes de aprovar</p>
      <p className="mt-1">Em cada questão, escolha Usar nova versão ou Manter versão anterior.</p>
      <div className="mt-2 flex flex-wrap gap-3">{pending.map(item =>
        <a key={item.question.number} className="font-medium underline" href={`#questao-aee-${item.question.number}`}>Questão {item.question.number}</a>)}</div>
    </div>}
    {editable && state && !state.approved && !canApprove && <p className="text-sm text-content-secondary">
      A aprovação da versão adaptada fica com Mylena Rocha, Coordenação ou Direção.
    </p>}
    {editable && canApprove && state && !state.approved && pending.length === 0 && <Button loading={busy}
      onClick={() => void act({ action: 'aprovar', version: state.version })}>Aprovar versão adaptada</Button>}
  </div>
}
