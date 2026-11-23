'use client'

import Link from 'next/link'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import type { ClassPanel } from '@/lib/essays/essayClassPanel'
import { MARK_STYLE } from '@/lib/essays/essayMarkStyles'

type Props = { promptId: number; panel: ClassPanel; hasCourse: boolean; demoCourse: boolean }
type Report = { granted: number; feedbackDelivered: number; skippedNotApproved: number; errors: Array<{ studentName: string; message: string }>; recreatedCourseWork: boolean }

const BATCH_SIZE = 5
const STATUS = { importada: 'a processar', transcrita: 'a analisar', analisada: 'a revisar', aprovada: 'aprovada' } as Record<string, string>

function Bar({ percent, weak }: { percent: number; weak?: boolean }) {
  return <span className="relative block h-2.5 w-full overflow-hidden rounded bg-surface-subtle">
    <span className={`absolute inset-y-0 left-0 rounded ${weak ? 'bg-content-secondary' : 'bg-harmonia-green'}`} style={{ width: `${Math.max(0, Math.min(100, percent))}%` }} />
  </span>
}

export default function ClassResults({ promptId, panel, hasCourse, demoCourse }: Props) {
  const router = useRouter()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState<Report | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [includeFeedback, setIncludeFeedback] = useState(true)
  const weakest = panel.criteria.filter((criterion) => criterion.percent !== null).sort((a, b) => a.percent! - b.percent!)[0]
  const maxBand = Math.max(1, ...panel.distribution.map((band) => band.count))
  const toSend = panel.totals.approved

  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)

  /** Lotes pequenos: cada requisição termina em poucos segundos, mesmo com a turma inteira. */
  async function send() {
    setBusy(true); setError(null); setReport(null)
    const ids = panel.students.filter((student) => student.status === 'aprovada').map((student) => student.submissionId)
    const total: Report = { granted: 0, feedbackDelivered: 0, skippedNotApproved: panel.totals.received - ids.length, errors: [], recreatedCourseWork: false }
    setProgress({ done: 0, total: ids.length })
    try {
      for (let start = 0; start < ids.length; start += BATCH_SIZE) {
        const response = await fetch(`/api/essays/prompts/${promptId}/classroom`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ includeFeedback, submissionIds: ids.slice(start, start + BATCH_SIZE) }) })
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(data.error ?? 'Não foi possível lançar as notas.')
        total.granted += data.granted; total.feedbackDelivered += data.feedbackDelivered
        total.errors.push(...data.errors); total.recreatedCourseWork ||= data.recreatedCourseWork
        setProgress({ done: Math.min(ids.length, start + BATCH_SIZE), total: ids.length })
      }
      setReport(total); setConfirming(false)
    } catch (err) {
      const message = err instanceof Error && err.message !== 'Failed to fetch' ? err.message : 'A conexão caiu no meio do lançamento.'
      setError(`${message} ${total.granted} nota(s) já tinham sido lançadas; pode lançar de novo, sem duplicar.`)
    } finally { setBusy(false); setProgress(null); router.refresh() }
  }

  return <section className="space-y-5 rounded-lg border border-border p-4">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="text-sm font-semibold">5. Resultados da turma</h2>
      <span className="text-xs text-content-secondary">Só correções aprovadas entram nas médias.</span>
    </div>

    <div className="grid gap-3 sm:grid-cols-4">
      {[
        ['Média da turma', panel.grade.average === null ? '—' : panel.grade.average.toLocaleString('pt-BR')],
        ['Menor e maior nota', panel.grade.min === null ? '—' : `${panel.grade.min.toLocaleString('pt-BR')} · ${panel.grade.max!.toLocaleString('pt-BR')}`],
        ['Aprovadas', `${panel.totals.approved} de ${panel.totals.received}`],
        ['Notas no Classroom', `${panel.totals.returned} de ${panel.totals.approved}`],
      ].map(([label, value]) => <div key={label} className="rounded-md bg-surface-subtle p-3">
        <div className="text-xs text-content-secondary">{label}</div>
        <div className="mt-1 font-mono text-lg font-semibold">{value}</div>
      </div>)}
    </div>

    {panel.totals.approved === 0
      ? <p className="text-sm text-content-secondary">Aprove a correção de pelo menos uma redação para ver os resultados da turma.</p>
      : <div className="grid gap-5 lg:grid-cols-2">
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Média por critério</h3>
            {panel.criteria.map((criterion) => <div key={criterion.id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_70px] items-center gap-3 text-sm">
              <span className="truncate" title={criterion.label}>{criterion.label}</span>
              <Bar percent={criterion.percent ?? 0} weak={weakest?.id === criterion.id} />
              <span className="text-right font-mono text-xs">{criterion.average === null ? '—' : `${criterion.average.toLocaleString('pt-BR')}/${criterion.max}`}</span>
            </div>)}
            {weakest && <p className="text-xs text-content-secondary">Ponto mais fraco da turma: <strong>{weakest.label}</strong> ({weakest.percent}% do máximo).</p>}
          </div>
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Distribuição das notas</h3>
            {panel.distribution.map((band) => <div key={band.label} className="grid grid-cols-[60px_minmax(0,1fr)_40px] items-center gap-3 text-sm">
              <span className="font-mono text-xs">{band.label}</span>
              <Bar percent={(band.count / maxBand) * 100} />
              <span className="text-right font-mono text-xs">{band.count}</span>
            </div>)}
          </div>
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Marcas na turma</h3>
            <ul className="space-y-1 text-sm">
              {panel.marksByCategory.map((item) => <li key={item.category} className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2"><span aria-hidden className="inline-block h-3 w-3 rounded-sm" style={{ background: MARK_STYLE[item.category].fill, outline: `1.5px solid ${MARK_STYLE[item.category].stroke}` }} />{item.label}</span>
                <span className="text-xs text-content-secondary">{item.marks} marca(s) em {item.students} aluno(s)</span>
              </li>)}
            </ul>
          </div>
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Erros que se repetem</h3>
            {panel.recurring.length
              ? <ul className="space-y-1 text-sm">{panel.recurring.map((item) => <li key={`${item.category}-${item.excerpt}`} className="flex justify-between gap-2"><span>“{item.excerpt}” <span className="text-xs text-content-secondary">· {MARK_STYLE[item.category].label}</span></span><span className="whitespace-nowrap text-xs text-content-secondary">{item.students} alunos</span></li>)}</ul>
              : <p className="text-sm text-content-secondary">Nenhum erro marcado em 2 ou mais alunos ainda. Com a turma inteira corrigida, esta lista vira pauta de aula.</p>}
          </div>
        </div>}

    <div className="overflow-x-auto rounded-md border border-border">
      <table className="w-full min-w-[640px] text-sm">
        <thead className="bg-surface-subtle text-left text-xs uppercase tracking-wide text-content-secondary">
          <tr><th className="px-3 py-2">Aluno</th>{panel.criteria.map((criterion) => <th key={criterion.id} className="px-2 py-2 text-center" title={criterion.label}>{criterion.id.length <= 3 ? criterion.id : criterion.label.split(' ')[0]}</th>)}<th className="px-3 py-2 text-right">Nota</th><th className="px-3 py-2">Situação</th></tr>
        </thead>
        <tbody>
          {panel.students.map((student) => <tr key={student.submissionId} className="border-t border-border">
            <td className="px-3 py-2"><Link href={`/redacao/propostas/${promptId}/corrigir/${student.submissionId}`} className="font-medium text-harmonia-green underline">{student.studentName}</Link></td>
            {panel.criteria.map((criterion) => <td key={criterion.id} className="px-2 py-2 text-center font-mono text-xs">{student.status === 'aprovada' ? student.levels[criterion.id] ?? '—' : '—'}</td>)}
            <td className="px-3 py-2 text-right font-mono">{student.status === 'aprovada' && student.finalGrade !== null ? student.finalGrade.toLocaleString('pt-BR') : '—'}</td>
            <td className="px-3 py-2 text-xs text-content-secondary">{student.returned ? 'nota no Classroom' : STATUS[student.status] ?? student.status}</td>
          </tr>)}
        </tbody>
      </table>
    </div>

    <div className="space-y-2 border-t border-border pt-4">
      <h3 className="text-sm font-semibold">6. Notas no Google Classroom</h3>
      {!hasCourse
        ? <p className="text-sm text-content-secondary">Vincule a turma do Classroom (passo 1) para lançar as notas.</p>
        : demoCourse
          ? <p className="text-sm text-content-secondary">Esta é a turma de demonstração, sem atividade real no Classroom. Use uma proposta com turma de verdade para lançar.</p>
          : <>
              <p className="text-sm">Cria a atividade “Redação” na turma (uma vez só) e lança a nota de cada redação aprovada, de 0 a 100. Redação ainda não aprovada é pulada.</p>
              <label className="flex items-start gap-2 text-sm">
                <input id="essay-include-feedback" type="checkbox" checked={includeFeedback} onChange={(event) => setIncludeFeedback(event.target.checked)} className="mt-1" />
                <span>Publicar a devolutiva (PDF) para cada aluno <span className="block text-xs text-content-secondary">Vira um material no mural da turma que só aquele aluno vê. O PDF fica no Drive da escola; relançar atualiza o mesmo arquivo, sem duplicar.</span></span>
              </label>
              {!confirming
                ? <button type="button" onClick={() => setConfirming(true)} disabled={!toSend || busy} className="min-h-10 rounded-md bg-harmonia-green px-4 text-sm font-medium text-action-primary-foreground disabled:opacity-60">Lançar {toSend} nota(s) no Classroom</button>
                : <div className="space-y-2 rounded-md border border-border p-3 text-sm">
                    <p><strong>Confirma?</strong> As notas{includeFeedback ? ' e as devolutivas' : ''} ficam visíveis para os alunos assim que forem lançadas.</p>
                    <div className="flex gap-2">
                      <button type="button" onClick={() => void send()} disabled={busy} className="min-h-10 rounded-md bg-harmonia-green px-4 text-sm font-medium text-action-primary-foreground disabled:opacity-60">{busy ? (progress ? `Lançando ${progress.done} de ${progress.total}…` : 'Lançando…') : 'Sim, lançar agora'}</button>
                      <button type="button" onClick={() => setConfirming(false)} disabled={busy} className="min-h-10 rounded-md border border-border bg-surface px-4 text-sm font-medium">Cancelar</button>
                    </div>
                  </div>}
            </>}
      {error && <p role="alert" className="rounded-md border border-border bg-surface-subtle px-3 py-2 text-sm">{error}</p>}
      {report && <div role="status" className="rounded-md border border-border p-3 text-sm">
        <p>{report.granted} nota(s) lançada(s){includeFeedback ? ` · ${report.feedbackDelivered} devolutiva(s) publicada(s)` : ''}{report.skippedNotApproved ? ` · ${report.skippedNotApproved} redação(ões) ainda não aprovada(s), puladas` : ''}.</p>
        {report.recreatedCourseWork && <p className="text-xs">A atividade anterior tinha sido apagada no Classroom; uma nova foi criada.</p>}
        {report.errors.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs">{report.errors.map((item) => <li key={item.studentName}>{item.studentName}: {item.message}</li>)}</ul>}
      </div>}
    </div>
  </section>
}
