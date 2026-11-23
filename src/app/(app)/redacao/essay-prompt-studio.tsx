'use client'

import { useMemo, useState } from 'react'
import type { EssayRubric, EssaySegment } from '@/lib/essays/essayRubric'
import type { GeneratedEssayPrompt } from '@/lib/essays/essayPromptGenerator'

type GradeOption = { value: string; label: string; segment: EssaySegment; gradeYear: number }
type Props = { grades: GradeOption[]; genres: Record<EssaySegment, string[]> }
type Result = { prompt: GeneratedEssayPrompt; rubric: EssayRubric }

const fieldClass = 'min-h-10 rounded-md border border-border bg-surface px-3 text-sm'
const KIND_LABEL = { texto: 'Texto', dados: 'Dados', imagem_descrita: 'Imagem descrita' } as const

export default function EssayPromptStudio({ grades, genres }: Props) {
  const [academicYear, setAcademicYear] = useState(2026)
  const [gradeValue, setGradeValue] = useState('ef9')
  const [bimester, setBimester] = useState(4)
  const grade = grades.find((item) => item.value === gradeValue) ?? grades[0]!
  const genreOptions = genres[grade.segment]
  const [genre, setGenre] = useState(genreOptions[0]!)
  const [themeHint, setThemeHint] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const effectiveGenre = genreOptions.includes(genre) ? genre : genreOptions[0]!

  async function generate() {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch('/api/essays/prompts/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ academicYear, segment: grade.segment, gradeYear: grade.gradeYear, bimester, genre: effectiveGenre, themeHint: themeHint.trim() || undefined }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error ?? 'Não foi possível gerar a proposta.')
      setResult(data as Result)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível gerar a proposta.')
    } finally {
      setLoading(false)
    }
  }

  const scoredCriteria = useMemo(() => {
    if (!result) return []
    if (result.rubric.kind === 'enem') return result.rubric.competencies.map((competency) => `${competency.id} · ${competency.label}`)
    return result.rubric.criteria.map((criterion) => `${criterion.label}: ${criterion.scored ? 'pontua' : 'só formativo'}`)
  }, [result])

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
      <label className="flex min-w-[260px] flex-1 flex-col gap-1 text-sm font-medium">Ideia de tema (opcional)
        <input id="essay-theme" value={themeHint} onChange={(event) => setThemeHint(event.target.value)} maxLength={300} placeholder="Ex.: uso do celular na escola" className={fieldClass} />
      </label>
      <button type="submit" disabled={loading} className="min-h-10 rounded-md bg-harmonia-green px-4 text-sm font-medium text-action-primary-foreground disabled:opacity-60">
        {loading ? 'Gerando…' : result ? 'Gerar outra' : 'Gerar proposta'}
      </button>
    </form>

    {loading && <p role="status" className="text-sm text-content-secondary">A IA está escrevendo o tema e os textos de apoio. Costuma levar de 20 a 60 segundos.</p>}
    {error && <p role="alert" className="rounded-md border border-border bg-surface-subtle px-3 py-2 text-sm">{error}</p>}

    {!result && !loading && <div className="rounded-lg border border-dashed border-border p-6 text-sm text-content-secondary">
      Escolha a série, o bimestre e o gênero e clique em <strong>Gerar proposta</strong>. A prévia mostra a folha que o aluno recebe e, ao lado, o que o professor precisa saber para corrigir. Nada é salvo nesta versão.
    </div>}

    {result && <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
      <article aria-label="Prévia da folha do aluno" className="mx-auto w-full max-w-[760px] rounded-sm border border-border bg-surface-raised p-8 shadow-sm">
        <header className="flex items-start gap-4 border-b border-border pb-4">
          <div aria-hidden className="grid h-16 w-16 shrink-0 place-items-center rounded border-2 border-dashed border-border text-[10px] text-content-secondary">QR do aluno</div>
          <div className="text-xs leading-relaxed text-content-secondary">
            <div className="text-sm font-bold tracking-wide text-harmonia-green">COLÉGIO HARMONIA</div>
            <div className="font-semibold text-content-primary">Redação · {result.prompt.genre}</div>
            <div>{grade.label} · {bimester}º bimestre · Aluno(a): ____________________</div>
          </div>
        </header>
        <section className="mt-4 rounded border border-content-primary/60 p-3">
          <div className="text-[11px] font-bold uppercase tracking-wider">Tema</div>
          <p className="mt-1 text-sm font-semibold">{result.prompt.theme}</p>
        </section>
        <section className="mt-4 space-y-3">
          {result.prompt.motivatingTexts.map((text) => <div key={text.label} className="rounded border border-border p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold">{text.label} · {text.title}</h3>
              <span className="text-[11px] text-content-secondary">{KIND_LABEL[text.kind]}</span>
            </div>
            <p className={`mt-1 whitespace-pre-line text-sm leading-relaxed ${text.kind === 'imagem_descrita' ? 'italic' : ''}`}>{text.content}</p>
            <p className="mt-1 text-[11px] text-content-secondary">{text.sourceNote}</p>
          </div>)}
        </section>
        <section className="mt-4">
          <div className="text-[11px] font-bold uppercase tracking-wider">Proposta</div>
          <p className="mt-1 whitespace-pre-line text-sm leading-relaxed">{result.prompt.command}</p>
          <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-content-secondary">
            {result.prompt.studentChecklist.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </section>
        <section aria-label={`${result.prompt.lines} linhas para escrever`} className="mt-5">
          {Array.from({ length: result.prompt.lines }, (_, index) => <div key={index} className="flex h-7 items-end border-b border-border">
            <span className="w-7 border-r border-border pb-1 font-mono text-[10px] text-content-secondary">{index + 1}</span>
          </div>)}
        </section>
        <footer className="mt-3 flex justify-between font-mono text-[10px] text-content-secondary">
          <span>PTR1-R · prévia</span>
          <span>Caneta azul ou preta · mínimo de {result.prompt.minimumLines} linhas</span>
        </footer>
      </article>

      <aside className="space-y-4">
        <section className="rounded-lg border border-border p-4">
          <h2 className="text-sm font-semibold">Para o professor</h2>
          <p className="mt-1 text-sm">{result.prompt.teacherNote}</p>
          <p className="mt-2 text-xs text-content-secondary">Prévia gerada por IA. Revise o tema e os textos antes de usar. Nada foi salvo.</p>
        </section>
        <section className="rounded-lg border border-border p-4">
          <h2 className="text-sm font-semibold">Habilidades em foco</h2>
          {result.prompt.focusSkills.length
            ? <ul className="mt-2 space-y-2">{result.prompt.focusSkills.map((skill) => <li key={skill.code} className="text-sm">
                <span className="mr-1 rounded border border-harmonia-green/40 bg-harmonia-green/10 px-1.5 py-0.5 font-mono text-xs">{skill.code}</span>
                {skill.howItShows}
              </li>)}</ul>
            : <p className="mt-1 text-sm text-content-secondary">{result.rubric.kind === 'enem' ? 'No Ensino Médio a régua são as competências do INEP.' : 'Nenhuma habilidade planejada até este bimestre.'}</p>}
        </section>
        <section className="rounded-lg border border-border p-4">
          <h2 className="text-sm font-semibold">Como será corrigida</h2>
          <ul className="mt-2 space-y-1 text-sm">{scoredCriteria.map((item) => <li key={item}>{item}</li>)}</ul>
        </section>
      </aside>
    </div>}
  </div>
}
