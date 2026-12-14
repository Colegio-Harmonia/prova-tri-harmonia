'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { EssayRubric, EssaySegment } from '@/lib/essays/essayRubric'
import type { GeneratedEssayPrompt } from '@/lib/essays/essayPromptGenerator'
import type { EssayPromptReview } from '@/lib/essays/essayPromptReview'

type StoredReview = EssayPromptReview & { draftHash: string; reviewedAt: string }
import {
  MAX_MOTIVATING_TEXTS,
  PAGE_ONE_CHAR_BUDGET,
  draftCharCount,
  emptyDraft,
  nextTextLabel,
  type EssayPromptDraft,
  type MotivatingText,
  type ReviewFinding,
} from '@/lib/essays/essayPromptDraft'

type GradeOption = { value: string; label: string; segment: EssaySegment; gradeYear: number }
type Props = { grades: GradeOption[]; genres: Record<EssaySegment, string[]> }
type Meta = { focusSkills: GeneratedEssayPrompt['focusSkills']; teacherNote: string; rubric: EssayRubric | null }

const fieldClass = 'min-h-10 rounded-md border border-border bg-surface px-3 text-sm'
const areaClass = 'w-full rounded-md border border-border bg-surface px-3 py-2 text-sm leading-relaxed'
const buttonClass = 'min-h-10 rounded-md border border-border bg-surface px-4 text-sm font-medium disabled:opacity-60'
const primaryClass = 'min-h-10 rounded-md bg-harmonia-green px-4 text-sm font-medium text-action-primary-foreground disabled:opacity-60'
const KIND_LABEL = { texto: 'Texto', dados: 'Dados', imagem_descrita: 'Imagem descrita' } as const
const ORIGIN_LABEL = { ia: 'Gerado pela IA', professor: 'Escrito por mim', anexado: 'Anexado de fonte externa' } as const
const SEVERITY_LABEL = { bloqueia: 'Corrigir', atencao: 'Atenção', sugestao: 'Sugestão' } as const
const VERDICT_LABEL = { adequada: 'Revisada: adequada', ajustes_recomendados: 'Revisada: ajustes recomendados', precisa_corrigir: 'Revisada: precisa corrigir' } as const

function linesFor(segment: EssaySegment, gradeYear: number) {
  if (segment === 'ensino-medio') return { lines: 30, minimum: 8 }
  return gradeYear <= 7 ? { lines: 20, minimum: 7 } : { lines: 25, minimum: 10 }
}

export function SheetPreview({ draft, gradeLabel, bimester }: { draft: EssayPromptDraft; gradeLabel: string; bimester: number }) {
  return <article aria-label="Prévia da folha do aluno" className="mx-auto w-full max-w-[760px] rounded-sm border border-border bg-surface-raised p-8 shadow-sm">
    <header className="flex items-start gap-4 border-b border-border pb-4">
      <div aria-hidden className="grid h-16 w-16 shrink-0 place-items-center rounded border-2 border-dashed border-border text-[10px] text-content-secondary">QR do aluno</div>
      <div className="text-xs leading-relaxed text-content-secondary">
        <div className="text-sm font-bold tracking-wide text-harmonia-green">COLÉGIO HARMONIA</div>
        <div className="font-semibold text-content-primary">Redação · {draft.genre}</div>
        <div>{gradeLabel} · {bimester}º bimestre · Aluno(a): ____________________</div>
      </div>
    </header>
    <section className="mt-4 rounded border border-content-primary/60 p-3">
      <div className="text-[11px] font-bold uppercase tracking-wider">Tema</div>
      <p className="mt-1 text-sm font-semibold">{draft.theme || '—'}</p>
    </section>
    <section className="mt-4 space-y-3">
      {draft.motivatingTexts.map((text, index) => <div key={`${text.label}-${index}`} className="rounded border border-border p-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold">{text.label}{text.title ? ` · ${text.title}` : ''}</h3>
          <span className="text-[11px] text-content-secondary">{KIND_LABEL[text.kind]}</span>
        </div>
        <p className={`mt-1 whitespace-pre-line text-sm leading-relaxed ${text.kind === 'imagem_descrita' ? 'italic' : ''}`}>{text.content}</p>
        {text.sourceNote && <p className="mt-1 text-[11px] text-content-secondary">{text.origin === 'anexado' ? `Fonte: ${text.sourceNote}` : text.sourceNote}</p>}
      </div>)}
    </section>
    <section className="mt-4">
      <div className="text-[11px] font-bold uppercase tracking-wider">Proposta</div>
      <p className="mt-1 whitespace-pre-line text-sm leading-relaxed">{draft.command}</p>
      {draft.studentChecklist.length > 0 && <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-content-secondary">
        {draft.studentChecklist.map((item) => <li key={item}>{item}</li>)}
      </ul>}
    </section>
    <div className="my-6 border-t-2 border-dashed border-border text-center text-[11px] text-content-secondary">depois: folha de rascunho (mesmo formato, sem QR) e a folha de redação, cada uma no seu A4</div>
    <section aria-label={`${draft.lines} linhas para escrever`}>
      {Array.from({ length: draft.lines }, (_, index) => <div key={index} className="flex h-7 items-end border-b border-border">
        <span className="w-7 border-r border-border pb-1 font-mono text-[10px] text-content-secondary">{index + 1}</span>
      </div>)}
    </section>
    <footer className="mt-3 flex justify-between font-mono text-[10px] text-content-secondary">
      <span>PTR1-R · prévia</span>
      <span>Caneta azul ou preta · mínimo de {draft.minimumLines} linhas</span>
    </footer>
  </article>
}

function TextEditor({ text, index, onChange, onRemove }: { text: MotivatingText; index: number; onChange: (next: MotivatingText) => void; onRemove: () => void }) {
  const id = `essay-text-${index}`
  const set = (patch: Partial<MotivatingText>) => onChange({ ...text, ...patch })
  return <fieldset className="space-y-3 rounded-lg border border-border p-4">
    <legend className="px-1 text-sm font-semibold">{text.label || nextTextLabel(index)}</legend>
    <div className="grid gap-3 md:grid-cols-3">
      <label className="flex flex-col gap-1 text-xs font-medium">Origem
        <select id={`${id}-origin`} value={text.origin} onChange={(event) => set({ origin: event.target.value as MotivatingText['origin'] })} className={fieldClass}>
          {Object.entries(ORIGIN_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs font-medium">Tipo
        <select id={`${id}-kind`} value={text.kind} onChange={(event) => set({ kind: event.target.value as MotivatingText['kind'] })} className={fieldClass}>
          {Object.entries(KIND_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs font-medium">Título
        <input id={`${id}-title`} value={text.title} onChange={(event) => set({ title: event.target.value })} maxLength={200} className={fieldClass} />
      </label>
    </div>
    <label className="flex flex-col gap-1 text-xs font-medium">{text.origin === 'anexado' ? 'Trecho da fonte (cole aqui)' : text.kind === 'imagem_descrita' ? 'Descrição da imagem' : 'Conteúdo'}
      <textarea id={`${id}-content`} value={text.content} onChange={(event) => set({ content: event.target.value })} rows={6} maxLength={6000} className={areaClass} />
    </label>
    <label className="flex flex-col gap-1 text-xs font-medium">{text.origin === 'anexado' ? 'Fonte (obrigatória): veículo ou autor, título, data' : 'Nota de origem'}
      <input id={`${id}-source`} value={text.sourceNote} onChange={(event) => set({ sourceNote: event.target.value })} maxLength={400} placeholder={text.origin === 'anexado' ? 'Ex.: Folha de S.Paulo, "Título da matéria", 12/11/2026' : 'Ex.: Texto elaborado para esta proposta'} className={fieldClass} />
    </label>
    <button type="button" onClick={onRemove} className="text-xs font-medium text-content-secondary underline">Remover este texto</button>
  </fieldset>
}

function FindingCard({ finding, onApply }: { finding: ReviewFinding; onApply?: () => void }) {
  const tone = finding.severity === 'bloqueia' ? 'border-l-4 border-l-content-primary' : finding.severity === 'atencao' ? 'border-l-4 border-l-harmonia-green' : 'border-l-4 border-l-border'
  return <li className={`rounded-md border border-border p-3 ${tone}`}>
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="rounded-full border border-border px-2 py-0.5 font-semibold">{SEVERITY_LABEL[finding.severity]}</span>
      <span className="font-medium">{finding.target}</span>
      <span className="text-content-secondary">{finding.source === 'regra' ? 'checagem fixa' : 'agente de IA'}</span>
    </div>
    <p className="mt-1.5 text-sm">{finding.issue}</p>
    <p className="mt-1 text-sm text-content-secondary">{finding.suggestion}</p>
    {finding.replacement && onApply && <details className="mt-2 text-sm">
      <summary className="cursor-pointer text-xs font-medium">Ver texto sugerido</summary>
      <p className="mt-1 whitespace-pre-line rounded bg-surface-subtle p-2 text-sm">{finding.replacement}</p>
      <button type="button" onClick={onApply} className="mt-2 text-xs font-semibold text-harmonia-green underline">Aplicar sugestão</button>
    </details>}
  </li>
}

export default function EssayPromptStudio({ grades, genres }: Props) {
  const [academicYear, setAcademicYear] = useState(2026)
  const [gradeValue, setGradeValue] = useState('ef9')
  const [bimester, setBimester] = useState(4)
  const grade = grades.find((item) => item.value === gradeValue) ?? grades[0]!
  const genreOptions = genres[grade.segment]
  const [genre, setGenre] = useState(genreOptions[0]!)
  const effectiveGenre = genreOptions.includes(genre) ? genre : genreOptions[0]!
  const [themeHint, setThemeHint] = useState('')

  const [draft, setDraft] = useState<EssayPromptDraft | null>(null)
  const [meta, setMeta] = useState<Meta>({ focusSkills: [], teacherNote: '', rubric: null })
  const [mode, setMode] = useState<'editar' | 'previa'>('previa')
  const [review, setReview] = useState<{ result: StoredReview; snapshot: string } | null>(null)
  const [busy, setBusy] = useState<'gerar' | 'revisar' | 'salvar' | null>(null)
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)

  const scope = { academicYear, segment: grade.segment, gradeYear: grade.gradeYear, bimester }
  const snapshot = useMemo(() => (draft ? JSON.stringify(draft) : ''), [draft])
  const reviewIsCurrent = review !== null && review.snapshot === snapshot
  const chars = draft ? draftCharCount(draft) : 0

  async function post<T>(url: string, body: unknown): Promise<T> {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(data.error ?? 'Não foi possível concluir a ação.')
    return data as T
  }

  async function generate() {
    setBusy('gerar'); setError(null)
    try {
      const data = await post<{ prompt: GeneratedEssayPrompt; rubric: EssayRubric }>('/api/essays/prompts/generate', { ...scope, genre: effectiveGenre, themeHint: themeHint.trim() || undefined })
      const { focusSkills, teacherNote, ...rest } = data.prompt
      setDraft(rest); setMeta({ focusSkills, teacherNote, rubric: data.rubric }); setReview(null); setMode('previa')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível gerar a proposta.')
    } finally { setBusy(null) }
  }

  function startBlank() {
    const { lines, minimum } = linesFor(grade.segment, grade.gradeYear)
    setDraft({ ...emptyDraft(effectiveGenre, lines, minimum), theme: themeHint.trim() })
    setMeta({ focusSkills: [], teacherNote: '', rubric: null }); setReview(null); setMode('editar'); setError(null)
  }

  async function runReview() {
    if (!draft) return
    setBusy('revisar'); setError(null)
    try {
      const data = await post<{ review: StoredReview }>('/api/essays/prompts/review', { ...scope, draft })
      setReview({ result: data.review, snapshot: JSON.stringify(draft) })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível revisar a proposta.')
    } finally { setBusy(null) }
  }

  const canSave = reviewIsCurrent && review!.result.verdict !== 'precisa_corrigir'
  async function save() {
    if (!draft || !review || !canSave) return
    setBusy('salvar'); setError(null)
    try {
      const data = await post<{ id: number }>('/api/essays/prompts', { ...scope, draft, review: review.result })
      router.push(`/redacao/propostas/${data.id}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar a proposta.')
      setBusy(null)
    }
  }

  const update = (patch: Partial<EssayPromptDraft>) => setDraft((current) => (current ? { ...current, ...patch } : current))
  const updateText = (index: number, next: MotivatingText) => setDraft((current) => current ? { ...current, motivatingTexts: current.motivatingTexts.map((text, i) => (i === index ? next : text)) } : current)
  const removeText = (index: number) => setDraft((current) => current ? { ...current, motivatingTexts: current.motivatingTexts.filter((_, i) => i !== index).map((text, i) => ({ ...text, label: nextTextLabel(i) })) } : current)
  const addText = (origin: MotivatingText['origin']) => setDraft((current) => current && current.motivatingTexts.length < MAX_MOTIVATING_TEXTS
    ? { ...current, motivatingTexts: [...current.motivatingTexts, { label: nextTextLabel(current.motivatingTexts.length), kind: 'texto', origin, title: '', content: '', sourceNote: origin === 'professor' ? 'Texto elaborado pela professora' : '' }] }
    : current)

  function applyFinding(finding: ReviewFinding) {
    if (!draft || !finding.replacement) return
    if (finding.target === 'tema') update({ theme: finding.replacement })
    else if (finding.target === 'comando') update({ command: finding.replacement })
    else if (finding.target === 'lembretes') update({ studentChecklist: finding.replacement.split('\n').map((line) => line.replace(/^[-•]\s*/, '').trim()).filter(Boolean) })
    else {
      const index = draft.motivatingTexts.findIndex((text) => text.label.trim() === finding.target)
      if (index >= 0 && draft.motivatingTexts[index]!.origin !== 'anexado') updateText(index, { ...draft.motivatingTexts[index]!, content: finding.replacement })
    }
  }

  const statusChip = !draft ? null : reviewIsCurrent
    ? <span className="rounded-full border border-harmonia-green/40 bg-harmonia-green/10 px-3 py-1 text-xs font-semibold">{VERDICT_LABEL[review!.result.verdict]}</span>
    : <span className="rounded-full border border-dashed border-border px-3 py-1 text-xs font-semibold">{review ? 'Editada depois da revisão: revise de novo' : 'Ainda não revisada'}</span>

  return <div className="space-y-5">
    <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); void generate() }}>
      <label className="flex flex-col gap-1 text-sm font-medium">Ano letivo
        <select id="essay-year" value={academicYear} onChange={(event) => setAcademicYear(Number(event.target.value))} className={fieldClass}>
          <option value={2026}>2026</option>
          <option value={2027}>2027</option>
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">Série
        <select id="essay-grade" value={gradeValue} onChange={(event) => setGradeValue(event.target.value)} className={fieldClass}>
          {grades.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">Bimestre
        <select id="essay-bimester" value={bimester} onChange={(event) => setBimester(Number(event.target.value))} className={fieldClass}>
          {[1, 2, 3, 4].map((value) => <option key={value} value={value}>{value}º</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">Gênero
        <select id="essay-genre" value={effectiveGenre} onChange={(event) => setGenre(event.target.value)} className={fieldClass}>
          {genreOptions.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
      <label className="flex min-w-[240px] flex-1 flex-col gap-1 text-sm font-medium">Ideia de tema (opcional)
        <input id="essay-theme" value={themeHint} onChange={(event) => setThemeHint(event.target.value)} maxLength={300} placeholder="Ex.: uso do celular na escola" className={fieldClass} />
      </label>
      <button type="submit" disabled={busy !== null} className={primaryClass}>{busy === 'gerar' ? 'Gerando…' : draft ? 'Gerar nova com IA' : 'Gerar com IA'}</button>
      <button type="button" disabled={busy !== null} onClick={startBlank} className={buttonClass}>Escrever do zero</button>
    </form>
    {draft && <p className="text-xs text-content-secondary">Gerar de novo ou escrever do zero substitui a proposta atual.</p>}

    {busy === 'gerar' && <p role="status" className="text-sm text-content-secondary">A IA está escrevendo o tema e os textos de apoio. Costuma levar de 20 a 60 segundos.</p>}
    {error && <p role="alert" className="rounded-md border border-border bg-surface-subtle px-3 py-2 text-sm">{error}</p>}

    {!draft && busy === null && <div className="rounded-lg border border-dashed border-border p-6 text-sm text-content-secondary">
      Gere uma proposta com IA ou escreva do zero. Depois você pode editar tudo, anexar textos de fonte externa e pedir a revisão do agente antes de usar. Nada é salvo nesta versão.
    </div>}

    {draft && <>
      <div className="flex flex-wrap items-center gap-3">
        <div role="group" aria-label="Modo" className="inline-flex overflow-hidden rounded-md border border-border">
          {(['editar', 'previa'] as const).map((value) => <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)} className={`min-h-10 px-4 text-sm font-medium ${mode === value ? 'bg-harmonia-green text-action-primary-foreground' : 'bg-surface text-content-secondary'}`}>{value === 'editar' ? 'Editar' : 'Prévia da folha'}</button>)}
        </div>
        <button type="button" onClick={() => void runReview()} disabled={busy !== null} className={primaryClass}>{busy === 'revisar' ? 'Revisando…' : 'Revisar com o agente'}</button>
        {statusChip}
        {canSave && <button type="button" onClick={() => void save()} disabled={busy !== null} className={primaryClass}>{busy === 'salvar' ? 'Salvando…' : 'Salvar proposta'}</button>}
        <span className={`text-xs ${chars > PAGE_ONE_CHAR_BUDGET ? 'font-semibold' : 'text-content-secondary'}`}>{chars} de ~{PAGE_ONE_CHAR_BUDGET} caracteres na página da proposta</span>
      </div>
      {busy === 'revisar' && <p role="status" className="text-sm text-content-secondary">O agente está lendo a proposta contra a série, o gênero e a matriz.</p>}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        {mode === 'previa'
          ? <SheetPreview draft={draft} gradeLabel={grade.label} bimester={bimester} />
          : <div className="space-y-4">
              <label className="flex flex-col gap-1 text-sm font-medium">Tema
                <textarea id="essay-edit-theme" value={draft.theme} onChange={(event) => update({ theme: event.target.value })} rows={2} maxLength={400} className={areaClass} />
              </label>
              <label className="flex flex-col gap-1 text-sm font-medium">Comando da proposta
                <textarea id="essay-edit-command" value={draft.command} onChange={(event) => update({ command: event.target.value })} rows={5} maxLength={3000} className={areaClass} />
              </label>
              {draft.motivatingTexts.map((text, index) => <TextEditor key={index} text={text} index={index} onChange={(next) => updateText(index, next)} onRemove={() => removeText(index)} />)}
              {draft.motivatingTexts.length < MAX_MOTIVATING_TEXTS && <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => addText('anexado')} className={buttonClass}>+ Anexar texto de fonte externa</button>
                <button type="button" onClick={() => addText('professor')} className={buttonClass}>+ Escrever um texto meu</button>
              </div>}
              <label className="flex flex-col gap-1 text-sm font-medium">Lembretes ao aluno (um por linha)
                <textarea id="essay-edit-checklist" value={draft.studentChecklist.join('\n')} onChange={(event) => update({ studentChecklist: event.target.value.split('\n').slice(0, 8) })} rows={4} className={areaClass} />
              </label>
            </div>}

        <aside className="space-y-4">
          <section className="rounded-lg border border-border p-4">
            <h2 className="text-sm font-semibold">Revisão do agente</h2>
            {!review && <p className="mt-1 text-sm text-content-secondary">Depois de editar ou anexar textos, clique em <strong>Revisar com o agente</strong>. Ele confere tema, comando, adequação à série, coerência com a matriz e a fonte dos textos anexados.</p>}
            {review && <>
              {!reviewIsCurrent && <p className="mt-1 text-xs font-semibold">A proposta mudou depois desta revisão.</p>}
              <p className="mt-1 text-sm">{review.result.summary}</p>
              {review.result.findings.length > 0
                ? <ul className="mt-3 space-y-2">{review.result.findings.map((finding, index) => <FindingCard key={`${finding.target}-${index}`} finding={finding} onApply={() => applyFinding(finding)} />)}</ul>
                : <p className="mt-2 text-sm text-content-secondary">Nenhum ajuste apontado.</p>}
              <p className="mt-3 text-xs text-content-secondary">O agente não confirma se uma notícia é verdadeira: confira os fatos na fonte.</p>
            </>}
          </section>
          {meta.teacherNote && <section className="rounded-lg border border-border p-4">
            <h2 className="text-sm font-semibold">Para o professor</h2>
            <p className="mt-1 text-sm">{meta.teacherNote}</p>
          </section>}
          {meta.focusSkills.length > 0 && <section className="rounded-lg border border-border p-4">
            <h2 className="text-sm font-semibold">Habilidades em foco</h2>
            <ul className="mt-2 space-y-2">{meta.focusSkills.map((skill) => <li key={skill.code} className="text-sm">
              <span className="mr-1 rounded border border-harmonia-green/40 bg-harmonia-green/10 px-1.5 py-0.5 font-mono text-xs">{skill.code}</span>
              {skill.howItShows}
            </li>)}</ul>
          </section>}
        </aside>
      </div>
    </>}
  </div>
}
