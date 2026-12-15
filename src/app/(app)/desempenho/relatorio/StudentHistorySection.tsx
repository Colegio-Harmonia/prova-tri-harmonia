'use client'

import { useEffect, useState } from 'react'
import type { HistoryExamKind, StudentHistory, StudentHistoryEntry, StudentHistoryOutcome } from '@/lib/students/studentHistory'
import { formatOfficialScore } from '@/lib/scoring/officialScore'

const KIND_LABELS: Record<HistoryExamKind, string> = { prova: 'Prova', atividade: 'Atividade', recuperacao: 'Recuperação' }
const KIND_PLURAL: Record<HistoryExamKind, [string, string]> = { prova: ['prova', 'provas'], atividade: ['atividade', 'atividades'], recuperacao: ['recuperação', 'recuperações'] }
const OUTCOME_LABELS: Record<Exclude<StudentHistoryOutcome, 'corrigida'>, string> = {
  ausente: 'Ausente',
  em_correcao: 'Em correção',
  nao_corrigida: 'Não corrigida',
}

const decimal = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

function count(n: number, [singular, plural]: [string, string]) {
  return `${n} ${n === 1 ? singular : plural}`
}

function gradeLabel(entry: StudentHistoryEntry) {
  if (entry.outcome !== 'corrigida') return OUTCOME_LABELS[entry.outcome]
  return entry.grade === null ? '—' : decimal.format(entry.grade)
}

function context(entry: StudentHistoryEntry) {
  const grade = `${entry.gradeYear}º ano${entry.segment === 'ensino-medio' ? ' EM' : ''}`
  return entry.bimester ? `${grade} · ${entry.bimester}º bimestre` : grade
}

export default function StudentHistorySection({ query }: { query: string }) {
  const [history, setHistory] = useState<StudentHistory | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    setHistory(null)
    setError(null)
    fetch(`/api/analytics/student-history?${query}`)
      .then(async (response) => ({ response, body: await response.json() }))
      .then(({ response, body }) => {
        if (!active) return
        if (response.ok && !body.error) setHistory(body)
        else setError('Não foi possível carregar o histórico deste aluno.')
      })
      .catch(() => { if (active) setError('Não foi possível carregar o histórico deste aluno.') })
    return () => { active = false }
  }, [query])

  if (error) return <p className="text-sm text-content-secondary">{error}</p>
  if (!history) return <p className="text-sm text-content-secondary">Carregando histórico…</p>

  return <div className="space-y-4">
    <section className="rounded border border-border bg-surface p-5">
      <h2 className="text-lg font-semibold text-content-primary">Histórico escolar de avaliações</h2>
      <p className="mt-2 text-sm text-content-secondary">Todas as provas, atividades impressas e recuperações do aluno, em todos os anos letivos, inclusive de avaliações arquivadas. Os filtros do Desempenho não se aplicam aqui. Cada professor vê só as próprias avaliações.</p>
      <p className="mt-2 text-sm text-content-secondary">A média do ano usa só as provas, como no Desempenho. Nota oficial: nota TRI quando a prova tem questões do banco ENEM; nas demais, o percentual de acerto.</p>
    </section>

    {history.years.length === 0
      ? <p className="rounded border border-border bg-surface p-5 text-sm text-content-secondary">Nenhuma avaliação registrada para este aluno.</p>
      : history.years.map((year) => {
        const kinds = (Object.keys(KIND_LABELS) as HistoryExamKind[]).filter((kind) => year.byKind[kind] > 0)
        return <section key={year.academicYear} className="rounded border border-border bg-surface p-5" aria-labelledby={`historico-${year.academicYear}`}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 id={`historico-${year.academicYear}`} className="text-lg font-semibold text-content-primary">{year.academicYear}</h3>
            <p className="text-sm text-content-secondary">Média das provas: <span className="font-semibold text-content-primary">{year.provaAverage === null ? '—' : decimal.format(year.provaAverage)}</span></p>
          </div>
          <p className="mt-1 text-sm text-content-secondary">
            {[count(year.assessments, ['avaliação', 'avaliações']), ...kinds.map((kind) => count(year.byKind[kind], KIND_PLURAL[kind])), ...(year.absences ? [count(year.absences, ['falta', 'faltas'])] : [])].join(' · ')}
          </p>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[32rem] text-left text-sm">
              <caption className="sr-only">Avaliações de {year.academicYear}</caption>
              <thead className="border-b border-border text-xs text-content-secondary">
                <tr>
                  <th scope="col" className="py-2 pr-3 font-medium">Data</th>
                  <th scope="col" className="py-2 pr-3 font-medium">Avaliação</th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">Nota</th>
                  <th scope="col" className="py-2 text-right font-medium">Nota oficial</th>
                </tr>
              </thead>
              <tbody>
                {year.entries.map((entry) => <tr key={entry.correctionId} className="border-b border-border last:border-0 align-top">
                  <td className="py-2 pr-3 text-content-secondary">{entry.date ? new Date(entry.date).toLocaleDateString('pt-BR') : '—'}</td>
                  <td className="py-2 pr-3">
                    <p className="font-medium text-content-primary">{KIND_LABELS[entry.examKind]} · {entry.subject}</p>
                    <p className="text-xs text-content-muted">{context(entry)}{entry.archived && <span className="ml-2 rounded border border-border px-1.5 py-0.5 text-content-secondary">arquivada</span>}</p>
                  </td>
                  <td className={`py-2 pr-3 text-right ${entry.outcome === 'corrigida' ? 'font-semibold text-content-primary' : 'text-content-secondary'}`}>{gradeLabel(entry)}</td>
                  <td className="py-2 text-right text-content-primary">{formatOfficialScore(entry.officialScore)}</td>
                </tr>)}
              </tbody>
            </table>
          </div>
        </section>
      })}
  </div>
}
