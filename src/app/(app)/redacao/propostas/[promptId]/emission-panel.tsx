'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'

type Sheet = { id: number; studentName: string; status: string; submissionId?: number | null }
type Course = { id: string; name: string; source: 'classroom' | 'prova-tri' }
type Props = { promptId: number; segment: string; gradeYear: number; status: string; courseId: string | null; courseName: string | null; initialSheets: Sheet[] }

const fieldClass = 'min-h-10 w-full rounded-md border border-border bg-surface px-3 text-sm'
const buttonClass = 'min-h-10 rounded-md border border-border bg-surface px-4 text-sm font-medium disabled:opacity-60'
const primaryClass = 'min-h-10 rounded-md bg-harmonia-green px-4 text-sm font-medium text-action-primary-foreground disabled:opacity-60'

async function downloadPdf(url: string, body: unknown, filename: string) {
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    throw new Error(data.error ?? 'Não foi possível gerar o PDF.')
  }
  const blob = await response.blob()
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = filename
  link.click()
  URL.revokeObjectURL(link.href)
}

export default function EssayEmissionPanel({ promptId, segment, gradeYear, status, courseId, courseName, initialSheets }: Props) {
  const router = useRouter()
  const [courses, setCourses] = useState<Course[] | null>(null)
  const [googleConnected, setGoogleConnected] = useState(false)
  const [selected, setSelected] = useState(courseId ?? '')
  const [sheets, setSheets] = useState(initialSheets)
  const [includePrompt, setIncludePrompt] = useState(true)
  const [includeDraft, setIncludeDraft] = useState(true)
  const [busy, setBusy] = useState<'alunos' | 'turma' | 'proposta' | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const emitted = status === 'emitida'

  useEffect(() => {
    if (courseId) return
    fetch(`/api/essays/courses?segment=${segment}&gradeYear=${gradeYear}`).then((response) => response.json()).then((data) => {
      setCourses(data.courses ?? [])
      setGoogleConnected(Boolean(data.googleConnected))
    }).catch(() => setError('Não foi possível listar as turmas.'))
  }, [courseId, segment, gradeYear])

  async function loadStudents() {
    const course = courses?.find((item) => item.id === selected)
    const name = course?.name ?? courseName
    if (!selected || !name) return
    setBusy('alunos'); setError(null); setMessage(null)
    try {
      const response = await fetch(`/api/essays/prompts/${promptId}/roster`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ courseId: selected, courseName: name }) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error ?? 'Não foi possível carregar os alunos.')
      setSheets((current) => data.sheets.map((sheet: Sheet) => ({ ...sheet, submissionId: current.find((item) => item.id === sheet.id)?.submissionId ?? null })))
      setMessage(data.created ? `${data.created} aluno(s) adicionados.` : 'Nenhum aluno novo na turma.')
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível carregar os alunos.')
    } finally { setBusy(null) }
  }

  async function generate(kind: 'turma' | 'proposta') {
    setBusy(kind); setError(null); setMessage(null)
    try {
      await downloadPdf(`/api/essays/prompts/${promptId}/sheets`, { kind, includePrompt, includeDraft }, kind === 'turma' ? `redacao-turma-${promptId}.pdf` : `proposta-redacao-${promptId}.pdf`)
      if (kind === 'turma') { setMessage('PDF da turma gerado. Imprima em A4, escala 100%.'); router.refresh() }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível gerar o PDF.')
    } finally { setBusy(null) }
  }

  return <aside className="space-y-4">
    <section className="rounded-lg border border-border p-4">
      <h2 className="text-sm font-semibold">1. Turma</h2>
      {courseId
        ? <p className="mt-1 text-sm">{courseName}</p>
        : <>
            <p className="mt-1 text-xs text-content-secondary">{googleConnected ? 'Turmas do seu Google Classroom.' : 'Sem login do Google: turmas desta série que o prova-tri já importou, Português primeiro.'}</p>
            <select id="essay-course" value={selected} onChange={(event) => setSelected(event.target.value)} className={`mt-2 ${fieldClass}`} disabled={!courses}>
              <option value="">{courses ? 'Escolha a turma' : 'Carregando turmas…'}</option>
              {courses?.map((course) => <option key={course.id} value={course.id}>{course.name}</option>)}
            </select>
          </>}
      <button type="button" onClick={() => void loadStudents()} disabled={!selected || busy !== null} className={`mt-3 ${buttonClass}`}>{busy === 'alunos' ? 'Carregando…' : sheets.length ? 'Atualizar alunos' : 'Carregar alunos'}</button>
      <p className="mt-2 text-xs text-content-secondary">A lista fica congelada: alunos novos ganham folha nova, e quem já tem folha não é duplicado.</p>
    </section>

    <section className="rounded-lg border border-border p-4">
      <h2 className="text-sm font-semibold">2. Alunos ({sheets.length})</h2>
      {sheets.length
        ? <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto text-sm">
            {sheets.map((sheet) => <li key={sheet.id} className="flex justify-between gap-2">
              {sheet.submissionId
                ? <Link href={`/redacao/propostas/${promptId}/corrigir/${sheet.submissionId}`} className="truncate font-medium text-harmonia-green underline">{sheet.studentName}</Link>
                : <span className="truncate">{sheet.studentName}</span>}
              <span className="whitespace-nowrap text-xs text-content-secondary">{sheet.submissionId ? 'redação recebida' : sheet.status === 'emitida' ? 'folha emitida' : 'a emitir'}</span>
            </li>)}
          </ul>
        : <p className="mt-1 text-sm text-content-secondary">Escolha a turma e carregue os alunos.</p>}
    </section>

    <section className="rounded-lg border border-border p-4">
      <h2 className="text-sm font-semibold">3. Imprimir</h2>
      <label className="mt-2 flex items-start gap-2 text-sm">
        <input id="essay-include-prompt" type="checkbox" checked={includePrompt} onChange={(event) => setIncludePrompt(event.target.checked)} className="mt-1" />
        <span>Incluir a página da proposta para cada aluno <span className="block text-xs text-content-secondary">Desmarque para imprimir a proposta uma vez e projetar ou distribuir à parte.</span></span>
      </label>
      <label className="mt-2 flex items-start gap-2 text-sm">
        <input id="essay-include-draft" type="checkbox" checked={includeDraft} onChange={(event) => setIncludeDraft(event.target.checked)} className="mt-1" />
        <span>Incluir folha de rascunho <span className="block text-xs text-content-secondary">Mesmo formato da folha de redação, sem QR: o scanner ignora.</span></span>
      </label>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => void generate('turma')} disabled={!sheets.length || busy !== null} className={primaryClass}>{busy === 'turma' ? 'Gerando PDF…' : emitted ? 'Baixar PDF da turma de novo' : 'Gerar PDF da turma'}</button>
        <button type="button" onClick={() => void generate('proposta')} disabled={busy !== null} className={buttonClass}>{busy === 'proposta' ? 'Gerando…' : 'Só a proposta'}</button>
      </div>
      <p className="mt-2 text-xs text-content-secondary">Um PDF com todos os alunos em ordem alfabética: proposta, rascunho e folha de redação, sem páginas em branco. Imprima só frente, em A4 e escala 100%. Baixar de novo repete os mesmos QR.</p>
    </section>
    {message && <p role="status" className="text-sm">{message}</p>}
    {error && <p role="alert" className="rounded-md border border-border bg-surface-subtle px-3 py-2 text-sm">{error}</p>}
  </aside>
}
