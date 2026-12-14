'use client'

import Link from 'next/link'
import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { EssayAnalysis, EssayMark } from '@/lib/essays/essayAnalysis'
import type { TeacherReview } from '@/lib/essays/essayGrading'
import { MARK_CATEGORY_KEYS, MARK_STYLE, type MarkCategoryKey } from '@/lib/essays/essayMarkStyles'
import type { EssayTranscription } from '@/lib/essays/essayTranscription'
import EssayStepper from '../../../../essay-stepper'

type Criterion = { id: string; label: string; levels: number[] }
type Geometry = { linesTopMm: number; spacingMm: number; marginLineMm: number; rightMm: number }
type Props = {
  submissionId: number
  promptId: number
  studentName: string
  status: 'importada' | 'transcrita' | 'analisada' | 'aprovada'
  scale: 'fundamental' | 'enem'
  scoredCriteria: Criterion[]
  criterionLabels: Record<string, string>
  geometry: Geometry
  totalLines: number
  minimumLines: number
  transcription: EssayTranscription | null
  analysis: EssayAnalysis | null
  teacherReview: TeacherReview | null
  finalGrade: number | null
  previousId: number | null
  nextId: number | null
}

const buttonClass = 'min-h-10 rounded-md border border-border bg-surface px-4 text-sm font-medium disabled:opacity-60'
const primaryClass = 'min-h-10 rounded-md bg-harmonia-green px-4 text-sm font-medium text-action-primary-foreground disabled:opacity-60'
const fieldClass = 'min-h-10 w-full rounded-md border border-border bg-surface px-3 text-sm'
const STATUS_LABEL = { importada: 'Importada', transcrita: 'Transcrita', analisada: 'Analisada pela IA', aprovada: 'Correção aprovada' } as const

function previewGrade(scale: Props['scale'], criteria: Criterion[], levels: Record<string, number>) {
  if (criteria.some((criterion) => levels[criterion.id] === undefined)) return null
  const sum = criteria.reduce((total, criterion) => total + levels[criterion.id]!, 0)
  return scale === 'enem' ? { label: `${sum} de 1000`, grade: Math.round(sum / 10) / 10 } : { label: `${sum} de ${criteria.length * 4}`, grade: Math.round((sum / (criteria.length * 4)) * 100) / 10 }
}

function MarkShape({ mark, geometry, transcription, selected, onSelect }: { mark: EssayMark; geometry: Geometry; transcription: EssayTranscription; selected: boolean; onSelect: () => void }) {
  const line = transcription.lines.find((item) => item.number === mark.line)
  const first = line?.words[mark.wordStart]
  const last = line?.words[mark.wordEnd]
  if (!first || !last) return null
  const style = MARK_STYLE[mark.category as MarkCategoryKey]
  const width = geometry.rightMm - geometry.marginLineMm
  const x = geometry.marginLineMm + first.x0 * width - 0.6
  const w = Math.max(2, (last.x1 - first.x0) * width + 1.2)
  const top = geometry.linesTopMm + (mark.line - 1) * geometry.spacingMm + geometry.spacingMm * 0.12
  const h = geometry.spacingMm * 0.86
  const base = top + h
  const wave = Array.from({ length: Math.max(2, Math.ceil(w / 1.6)) }, (_, index) => `${index === 0 ? 'M' : 'L'}${(x + index * 1.6).toFixed(2)},${(base + (index % 2 ? 0.6 : -0.2)).toFixed(2)}`).join(' ')
  return <g role="button" tabIndex={0} aria-label={`${style.label}: ${mark.comment}`} onClick={onSelect} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect() } }} style={{ cursor: 'pointer' }}>
    {style.shape === 'ellipse'
      ? <ellipse cx={x + w / 2} cy={top + h / 2} rx={w / 2 + 0.8} ry={h / 2} fill={style.fill} stroke={style.stroke} strokeWidth={0.35} />
      : <rect x={x} y={top} width={w} height={h} rx={0.6} fill={style.fill} stroke={style.shape === 'box' || style.shape === 'strike' ? style.stroke : 'none'} strokeWidth={0.3} />}
    {style.shape === 'wavy' && <path d={wave} fill="none" stroke={style.stroke} strokeWidth={0.35} />}
    {style.shape === 'strike' && <line x1={x} y1={top + h / 2} x2={x + w} y2={top + h / 2} stroke={style.stroke} strokeWidth={0.35} />}
    {style.shape === 'double' && <><line x1={x} y1={base - 0.2} x2={x + w} y2={base - 0.2} stroke={style.stroke} strokeWidth={0.25} /><line x1={x} y1={base + 0.5} x2={x + w} y2={base + 0.5} stroke={style.stroke} strokeWidth={0.25} /></>}
    {selected && <rect x={x - 0.8} y={top - 0.8} width={w + 1.6} height={h + 1.6} rx={0.8} fill="none" stroke="#111" strokeWidth={0.5} />}
  </g>
}

export default function CorrectionWorkspace(props: Props) {
  const router = useRouter()
  const { geometry, scoredCriteria, criterionLabels } = props
  const [transcription, setTranscription] = useState(props.transcription)
  const [analysis, setAnalysis] = useState(props.analysis)
  const [review, setReview] = useState<TeacherReview>(props.teacherReview ?? { markDecisions: {}, manualMarks: [], levels: Object.fromEntries((props.analysis?.scores ?? []).map((score) => [score.criterion, score.level])), comment: '' })
  const [status, setStatus] = useState(props.status)
  const [view, setView] = useState<'manuscrito' | 'transcricao' | 'editar'>('manuscrito')
  const [hidden, setHidden] = useState<Set<MarkCategoryKey>>(new Set())
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [editLines, setEditLines] = useState<Record<number, string>>({})
  const [draftMark, setDraftMark] = useState<{ line: number; wordStart: number; wordEnd: number } | null>(null)
  const [newMark, setNewMark] = useState({ category: 'ortografia' as MarkCategoryKey, criterion: Object.keys(criterionLabels)[0] ?? '', comment: '', suggestion: '' })
  const approved = status === 'aprovada'

  const marks = useMemo(() => {
    const fromAi = (analysis?.marks ?? []).filter((mark) => review.markDecisions[mark.id] !== 'removida')
    return [...fromAi, ...review.manualMarks]
  }, [analysis, review])
  const visibleMarks = marks.filter((mark) => !hidden.has(mark.category as MarkCategoryKey))
  const selected = marks.find((mark) => mark.id === selectedId) ?? null
  const counts = Object.fromEntries(MARK_CATEGORY_KEYS.map((key) => [key, marks.filter((mark) => mark.category === key).length]))
  const grade = previewGrade(props.scale, scoredCriteria, review.levels)
  const aiLevels = Object.fromEntries((analysis?.scores ?? []).map((score) => [score.criterion, score]))
  const writtenLines = transcription?.lines.filter((line) => line.words.length).length ?? 0

  async function call<T>(url: string, method: 'POST' | 'PUT', body?: unknown): Promise<T> {
    const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(data.error ?? 'Não foi possível concluir a ação.')
    return data as T
  }
  async function run(label: string, action: () => Promise<void>) {
    setBusy(label); setError(null); setNotice(null)
    try { await action() } catch (err) { setError(err instanceof Error ? err.message : 'Não foi possível concluir a ação.') } finally { setBusy(null) }
  }

  const base = `/api/essays/submissions/${props.submissionId}`
  const transcribe = () => run('transcrever', async () => {
    const data = await call<{ transcription: EssayTranscription }>(`${base}/transcribe`, 'POST')
    setTranscription(data.transcription); setAnalysis(null); setStatus('transcrita'); setView('transcricao')
  })
  const analyze = () => run('analisar', async () => {
    const data = await call<{ analysis: EssayAnalysis; teacherReview: TeacherReview }>(`${base}/analyze`, 'POST')
    setAnalysis(data.analysis); setReview(data.teacherReview); setStatus('analisada'); setView('manuscrito')
  })
  const saveTranscription = () => run('transcricao', async () => {
    const lines = Object.entries(editLines).map(([number, text]) => ({ number: Number(number), text }))
    const data = await call<{ transcription: EssayTranscription }>(`${base}/transcription`, 'PUT', { lines })
    setTranscription(data.transcription); setEditLines({}); setView('transcricao')
    if (analysis) { setAnalysis(null); setStatus('transcrita'); setNotice('Transcrição corrigida. A análise anterior foi descartada: analise de novo.') }
  })
  const saveReview = (approve: boolean) => run(approve ? 'aprovar' : 'salvar', async () => {
    const data = await call<{ status: Props['status']; grade?: number }>(`${base}/review`, 'PUT', { review, approve })
    setStatus(data.status)
    setNotice(approve ? `Correção aprovada. Nota ${data.grade?.toLocaleString('pt-BR')}.` : 'Rascunho salvo.')
    router.refresh()
  })
  const reopen = () => run('reabrir', async () => {
    const data = await call<{ status: Props['status'] }>(`${base}/review`, 'PUT', { review, reopen: true })
    setStatus(data.status); router.refresh()
  })

  function removeSelected() {
    if (!selected) return
    if (selected.source === 'professor') setReview((current) => ({ ...current, manualMarks: current.manualMarks.filter((mark) => mark.id !== selected.id) }))
    else setReview((current) => ({ ...current, markDecisions: { ...current.markDecisions, [selected.id]: 'removida' } }))
    setSelectedId(null)
  }
  function keepSelected() {
    if (selected?.source === 'ia') setReview((current) => ({ ...current, markDecisions: { ...current.markDecisions, [selected.id]: 'aceita' } }))
  }
  function clickWord(line: number, index: number) {
    if (approved || !analysis) return
    setDraftMark((current) => current && current.line === line && index >= current.wordStart && current.wordStart === current.wordEnd ? { line, wordStart: current.wordStart, wordEnd: index } : { line, wordStart: index, wordEnd: index })
  }
  function addManualMark() {
    if (!draftMark || !newMark.comment.trim()) return
    const mark = { id: `prof-${Date.now()}`, ...draftMark, category: newMark.category, criterion: newMark.criterion, comment: newMark.comment.trim(), suggestion: newMark.suggestion.trim() || undefined, source: 'professor' as const }
    setReview((current) => ({ ...current, manualMarks: [...current.manualMarks, mark] }))
    setDraftMark(null); setNewMark((current) => ({ ...current, comment: '', suggestion: '' })); setSelectedId(mark.id)
  }

  const quote = (mark: Pick<EssayMark, 'line' | 'wordStart' | 'wordEnd'>) => transcription?.lines.find((line) => line.number === mark.line)?.words.slice(mark.wordStart, mark.wordEnd + 1).map((word) => word.t).join(' ') ?? ''

  return <div className="space-y-4">
    <EssayStepper current="correcao" done={['proposta', 'folhas', 'scan']} hrefs={{ folhas: `/redacao/propostas/${props.promptId}`, scan: `/redacao/propostas/${props.promptId}` }} />
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <Link href={`/redacao/propostas/${props.promptId}`} className="text-sm text-content-secondary underline">Voltar à proposta</Link>
        <h1 className="mt-1 text-lg font-semibold">{props.studentName}</h1>
        <span className="rounded-full border border-border px-2 py-0.5 text-xs font-semibold">{STATUS_LABEL[status]}</span>
        {transcription && <span className="ml-2 text-xs text-content-secondary">{writtenLines} de {props.totalLines} linhas escritas{writtenLines < props.minimumLines ? ` · abaixo do mínimo de ${props.minimumLines}` : ''}</span>}
      </div>
      <div className="flex gap-2">
        {props.previousId && <Link href={`/redacao/propostas/${props.promptId}/corrigir/${props.previousId}`} className={buttonClass + ' inline-flex items-center'}>‹ Anterior</Link>}
        {props.nextId && <Link href={`/redacao/propostas/${props.promptId}/corrigir/${props.nextId}`} className={buttonClass + ' inline-flex items-center'}>Próximo ›</Link>}
      </div>
    </div>

    <div className="flex flex-wrap items-center gap-2">
      {!approved && <button type="button" onClick={transcribe} disabled={busy !== null} className={transcription ? buttonClass : primaryClass}>{busy === 'transcrever' ? 'Transcrevendo… (até 1 min)' : transcription ? 'Transcrever de novo' : 'Transcrever com IA'}</button>}
      {!approved && transcription && <button type="button" onClick={analyze} disabled={busy !== null} className={analysis ? buttonClass : primaryClass}>{busy === 'analisar' ? 'Analisando… (até 1 min)' : analysis ? 'Analisar de novo' : 'Analisar com IA'}</button>}
      {transcription && <div role="group" aria-label="Visualização" className="inline-flex overflow-hidden rounded-md border border-border">
        {(['manuscrito', 'transcricao', ...(approved ? [] : ['editar'])] as const).map((value) => <button key={value} type="button" aria-pressed={view === value} onClick={() => setView(value as typeof view)} className={`min-h-10 px-3 text-sm font-medium ${view === value ? 'bg-harmonia-green text-action-primary-foreground' : 'bg-surface text-content-secondary'}`}>{value === 'manuscrito' ? 'Manuscrito' : value === 'transcricao' ? 'Transcrição' : 'Corrigir transcrição'}</button>)}
      </div>}
    </div>
    {(busy === 'transcrever' || busy === 'analisar') && <p role="status" className="text-sm text-content-secondary">{busy === 'transcrever' ? 'A IA está lendo a letra do aluno, linha por linha. O texto sai literal, com os erros do aluno.' : 'A IA está marcando trechos e sugerindo os níveis. Você revisa tudo antes de aprovar.'}</p>}
    {error && <p role="alert" className="rounded-md border border-border bg-surface-subtle px-3 py-2 text-sm">{error}</p>}
    {notice && <p role="status" className="text-sm">{notice}</p>}
    {transcription?.lineCheck === 'divergente' && <p role="status" className="rounded-md border border-dashed border-border px-3 py-2 text-sm">Não consegui conferir a numeração das linhas pela imagem. Confira em <strong>Corrigir transcrição</strong> se cada texto está na linha certa: uma linha pulada desloca as marcas.</p>}

    {analysis && view !== 'editar' && <div className="flex flex-wrap gap-2">
      {MARK_CATEGORY_KEYS.filter((key) => counts[key]).map((key) => {
        const on = !hidden.has(key)
        return <button key={key} type="button" aria-pressed={on} onClick={() => setHidden((current) => { const next = new Set(current); if (on) next.add(key); else next.delete(key); return next })} className={`inline-flex items-center gap-2 rounded-full border border-border px-3 py-1 text-xs font-medium ${on ? '' : 'opacity-50'}`}>
          <span aria-hidden className="inline-block h-3 w-3 rounded-sm" style={{ background: on ? MARK_STYLE[key].fill : 'transparent', outline: `1.5px solid ${MARK_STYLE[key].stroke}` }} />
          {MARK_STYLE[key].label} <span className="text-content-secondary">{counts[key]}</span>
        </button>
      })}
    </div>}

    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
      <div className="min-w-0">
        {view === 'manuscrito' || !transcription
          ? <div className="relative mx-auto w-full max-w-[820px] overflow-hidden rounded-sm border border-border shadow-sm" style={{ aspectRatio: '210 / 297' }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/essays/submissions/${props.submissionId}/image`} alt={`Redação de ${props.studentName}, escaneada`} className="absolute inset-0 h-full w-full" />
              {transcription && <svg viewBox="0 0 210 297" preserveAspectRatio="none" className="absolute inset-0 h-full w-full" style={{ mixBlendMode: 'multiply' }}>
                {visibleMarks.map((mark) => <MarkShape key={mark.id} mark={mark} geometry={geometry} transcription={transcription} selected={mark.id === selectedId} onSelect={() => setSelectedId(mark.id)} />)}
              </svg>}
            </div>
          : view === 'transcricao'
            ? <div className="rounded-lg border border-border p-4">
                <p className="mb-3 text-xs text-content-secondary">{analysis && !approved ? 'Clique numa palavra e depois em outra da mesma linha para marcar um trecho seu.' : 'Transcrição literal, com os erros do aluno.'}</p>
                <ol className="space-y-1 font-mono text-sm">
                  {transcription.lines.map((line) => <li key={line.number} className="flex gap-3">
                    <span className="w-6 shrink-0 text-right text-content-secondary">{line.number}</span>
                    <span className="flex flex-wrap gap-x-1.5">{line.words.map((word, index) => {
                      const mark = visibleMarks.find((item) => item.line === line.number && index >= item.wordStart && index <= item.wordEnd)
                      const inDraft = draftMark && draftMark.line === line.number && index >= draftMark.wordStart && index <= draftMark.wordEnd
                      const style = mark ? MARK_STYLE[mark.category as MarkCategoryKey] : null
                      return <button key={index} type="button" onClick={() => { if (!draftMark && mark) setSelectedId(mark.id); else clickWord(line.number, index) }} className={`rounded px-0.5 ${inDraft ? 'outline outline-2 outline-content-primary' : ''}`} style={style ? { background: style.fill, boxShadow: `inset 0 -2px 0 ${style.stroke}` } : undefined}>{word.t}</button>
                    })}</span>
                  </li>)}
                </ol>
              </div>
            : <div className="space-y-2 rounded-lg border border-border p-4">
                <p className="text-xs text-content-secondary">Corrija só o que a IA leu errado, mantendo os erros reais do aluno. Salvar descarta a análise anterior.</p>
                {transcription.lines.map((line) => <label key={line.number} className="flex items-center gap-2 text-sm">
                  <span className="w-6 text-right font-mono text-content-secondary">{line.number}</span>
                  <input id={`line-${line.number}`} value={editLines[line.number] ?? line.words.map((word) => word.t).join(' ')} onChange={(event) => setEditLines((current) => ({ ...current, [line.number]: event.target.value }))} className={fieldClass} />
                </label>)}
                <button type="button" onClick={saveTranscription} disabled={busy !== null || !Object.keys(editLines).length} className={primaryClass}>{busy === 'transcricao' ? 'Salvando…' : 'Salvar transcrição'}</button>
              </div>}
        {!transcription && <p className="mt-3 text-sm text-content-secondary">Clique em <strong>Transcrever com IA</strong> para ler a letra do aluno. Só a área das linhas vai para a IA, sem nome nem QR.</p>}
      </div>

      <aside className="space-y-4">
        {draftMark && <section className="space-y-2 rounded-lg border border-border p-4">
          <h2 className="text-sm font-semibold">Nova marca · linha {draftMark.line}</h2>
          <p className="rounded bg-surface-subtle px-2 py-1 font-mono text-sm">{quote(draftMark)}</p>
          <select id="new-mark-category" value={newMark.category} onChange={(event) => setNewMark((current) => ({ ...current, category: event.target.value as MarkCategoryKey }))} className={fieldClass}>
            {MARK_CATEGORY_KEYS.map((key) => <option key={key} value={key}>{MARK_STYLE[key].label}</option>)}
          </select>
          <select id="new-mark-criterion" value={newMark.criterion} onChange={(event) => setNewMark((current) => ({ ...current, criterion: event.target.value }))} className={fieldClass}>
            {Object.entries(criterionLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
          <textarea id="new-mark-comment" value={newMark.comment} onChange={(event) => setNewMark((current) => ({ ...current, comment: event.target.value }))} rows={2} maxLength={600} placeholder="Comentário para o aluno" className="w-full rounded-md border border-border bg-surface px-3 py-2 text-sm" />
          <input id="new-mark-suggestion" value={newMark.suggestion} onChange={(event) => setNewMark((current) => ({ ...current, suggestion: event.target.value }))} maxLength={600} placeholder="Sugestão de reescrita (opcional)" className={fieldClass} />
          <div className="flex gap-2"><button type="button" onClick={addManualMark} disabled={!newMark.comment.trim()} className={primaryClass}>Adicionar marca</button><button type="button" onClick={() => setDraftMark(null)} className={buttonClass}>Cancelar</button></div>
        </section>}

        {selected && <section className="space-y-2 rounded-lg border border-border p-4">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-full px-2 py-0.5 font-semibold" style={{ background: MARK_STYLE[selected.category as MarkCategoryKey].fill }}>{MARK_STYLE[selected.category as MarkCategoryKey].label}</span>
            <span className="text-content-secondary">{criterionLabels[selected.criterion] ?? selected.criterion} · linha {selected.line} · {selected.source === 'ia' ? (review.markDecisions[selected.id] === 'aceita' ? 'IA, mantida' : 'sugestão da IA') : 'sua marca'}</span>
          </div>
          <p className="rounded bg-surface-subtle px-2 py-1 font-mono text-sm">{quote(selected)}</p>
          <p className="text-sm">{selected.comment}</p>
          {selected.suggestion && <p className="text-sm"><strong>Sugestão:</strong> {selected.suggestion}</p>}
          {!approved && <div className="flex gap-2">
            {selected.source === 'ia' && review.markDecisions[selected.id] !== 'aceita' && <button type="button" onClick={keepSelected} className={buttonClass}>Manter</button>}
            <button type="button" onClick={removeSelected} className={buttonClass}>Remover marca</button>
          </div>}
        </section>}

        {analysis && <section className="space-y-3 rounded-lg border border-border p-4">
          <h2 className="text-sm font-semibold">{props.scale === 'enem' ? 'Competências do ENEM' : 'Critérios que pontuam'}</h2>
          {scoredCriteria.map((criterion) => {
            const ai = aiLevels[criterion.id]
            return <div key={criterion.id} className="space-y-1.5 border-b border-border pb-3 last:border-0">
              <div className="flex justify-between gap-2 text-sm"><span className="font-medium">{props.scale === 'enem' ? `${criterion.id} · ` : ''}{criterion.label}</span><span className="font-mono">{review.levels[criterion.id] ?? '—'}</span></div>
              <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${criterion.levels.length}, minmax(0, 1fr))` }}>
                {criterion.levels.map((level) => {
                  const on = review.levels[criterion.id] === level
                  return <button key={level} type="button" disabled={approved} aria-pressed={on} onClick={() => setReview((current) => ({ ...current, levels: { ...current.levels, [criterion.id]: level } }))} className={`rounded border px-1 py-1 font-mono text-xs ${on ? 'border-harmonia-green bg-harmonia-green text-action-primary-foreground' : ai?.level === level ? 'border-dashed border-harmonia-green' : 'border-border'}`}>{level}</button>
                })}
              </div>
              {ai && <p className="text-xs text-content-secondary">IA sugeriu {ai.level}: {ai.justification}</p>}
            </div>
          })}
          <div className="flex items-baseline justify-between rounded-md bg-surface-subtle px-3 py-2">
            <span className="text-sm">Nota do boletim{grade ? ` (${grade.label})` : ''}</span>
            <span className="font-mono text-xl font-bold">{approved && props.finalGrade !== null ? props.finalGrade.toLocaleString('pt-BR') : grade ? grade.grade.toLocaleString('pt-BR') : '—'}</span>
          </div>
          {analysis.flags.length > 0 && <div className="rounded-md border border-border p-2 text-sm"><strong>Para conferir:</strong><ul className="list-disc pl-5">{analysis.flags.map((flag) => <li key={flag}>{flag}</li>)}</ul></div>}
          <p className="text-sm">{analysis.summary}</p>
          <div className="text-sm"><strong>Próximos passos para o aluno</strong><ul className="list-disc pl-5">{analysis.nextSteps.map((step) => <li key={step}>{step}</li>)}</ul></div>
          <label className="block text-sm font-medium">Comentário seu para o aluno
            <textarea id="teacher-comment" value={review.comment ?? ''} disabled={approved} onChange={(event) => setReview((current) => ({ ...current, comment: event.target.value }))} rows={3} maxLength={2000} className="mt-1 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm" />
          </label>
          {approved
            ? <div className="flex flex-wrap gap-2">
                <a href={`/api/essays/submissions/${props.submissionId}/feedback`} className={primaryClass + ' inline-flex items-center'}>Baixar devolutiva (PDF)</a>
                <button type="button" onClick={reopen} disabled={busy !== null} className={buttonClass}>Reabrir correção</button>
              </div>
            : <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => saveReview(true)} disabled={busy !== null || !grade} className={primaryClass}>{busy === 'aprovar' ? 'Aprovando…' : 'Aprovar correção'}</button>
                <button type="button" onClick={() => saveReview(false)} disabled={busy !== null} className={buttonClass}>Salvar rascunho</button>
              </div>}
        </section>}
      </aside>
    </div>
  </div>
}
