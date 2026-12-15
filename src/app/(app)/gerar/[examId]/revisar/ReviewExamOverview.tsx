import Link from 'next/link'

type Overview = { id: number; subject: string; gradeYear: number; bimester: number | null; status: string; examKind: string }
type Documents = Pick<Overview, 'examKind'> & { provaDocUrl: string | null; gabaritoDocUrl: string | null; mapaDocUrl: string | null }

const STATUS_LABELS: Record<string, string> = {
  rascunho: 'Rascunho',
  atribuido: 'Atribuído',
  em_andamento: 'Em andamento',
  em_revisao: 'Em aprovação',
  revisao_concluida: 'Revisão concluída',
  aprovado: 'Aprovado',
  impresso: 'Impresso',
  aplicado: 'Aplicado',
  parcialmente_corrigida: 'Parcialmente corrigida',
  corrigido: 'Corrigido',
}

const STATUS_COLORS: Record<string, string> = {
  rascunho: 'bg-surface-subtle text-content-secondary',
  atribuido: 'bg-status-info-surface text-status-info-content',
  em_andamento: 'bg-status-warning-surface text-status-warning-content',
  em_revisao: 'bg-status-warning-surface text-status-warning-content',
  revisao_concluida: 'bg-status-success-surface text-status-success-content',
  aprovado: 'bg-harmonia-green/10 text-harmonia-green',
  impresso: 'bg-content-muted text-content-inverse',
  aplicado: 'bg-violet-50 text-violet-700',
  parcialmente_corrigida: 'bg-violet-50 text-violet-700',
  corrigido: 'bg-content-primary text-content-inverse',
}

function StatusBadge({ status }: { status: string }) {
  return <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${STATUS_COLORS[status] ?? 'bg-surface-subtle text-content-secondary'}`}>{STATUS_LABELS[status] ?? status}</span>
}


export function reviewDocumentsAvailable(status: string) {
  return ['aprovado', 'impresso', 'aplicado', 'corrigido'].includes(status)
}

export function ReviewExamSummary({ exam, objectiveCount, discursiveCount, assigneeName }: {
  exam: Overview; objectiveCount: number; discursiveCount: number; assigneeName?: string | null
}) {
  return <div className="min-w-0">
    <div className="flex flex-wrap items-center gap-2">
      <h1 className="text-lg font-semibold">
        {exam.subject} — {exam.gradeYear}º ano{exam.bimester ? ` — ${exam.bimester}º bimestre` : ''}
      </h1>
      <StatusBadge status={exam.status} />
    </div>
    <p className="text-sm text-content-secondary">
      {objectiveCount} objetivas + {discursiveCount} descritivas
      {assigneeName && ` · ${exam.examKind === 'prova' ? 'atribuída a' : 'responsável'} ${assigneeName}`}
    </p>
  </div>
}

export function ReviewAdaptationLink({ exam }: { exam: Pick<Overview, 'id' | 'status'> }) {
  if (!reviewDocumentsAvailable(exam.status)) return null
  return <Link href={`/gerar/${exam.id}/adaptar`}
    className="inline-flex min-h-10 items-center rounded border border-harmonia-green px-4 text-sm font-medium text-harmonia-green">
    Adaptação de Atividade
  </Link>
}

export function ReviewExamDocuments({ exam }: { exam: Documents }) {
  if (!exam.provaDocUrl && !exam.gabaritoDocUrl && !exam.mapaDocUrl) return null
  return <div className="rounded border border-harmonia-green/30 bg-harmonia-green/5 p-4 text-sm">
          <p className="font-medium text-harmonia-green">Documentos:</p>
          <ul className="mt-1 list-disc pl-5">
            {exam.provaDocUrl && <li><a className="underline" href={exam.provaDocUrl} target="_blank" rel="noreferrer">{exam.examKind === 'prova' ? 'Prova' : 'Atividade'}</a></li>}
            {exam.gabaritoDocUrl && <li><a className="underline" href={exam.gabaritoDocUrl} target="_blank" rel="noreferrer">{exam.examKind === 'reforco_enem' ? 'Gabarito comentado' : exam.examKind === 'atividade' ? 'Gabarito da atividade' : 'Gabarito'}</a></li>}
            {exam.mapaDocUrl && <li><a className="underline" href={exam.mapaDocUrl} target="_blank" rel="noreferrer">{exam.examKind === 'prova' ? 'Mapa da prova' : 'Mapa da atividade'}</a></li>}
          </ul>
        </div>
}
