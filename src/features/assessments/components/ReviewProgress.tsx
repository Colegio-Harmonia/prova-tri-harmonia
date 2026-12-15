import type { ExamKind } from '@/db/schema'

const PROOF_STEPS = ['Atribuída', 'Em aprovação', 'Aprovada', 'Impressa', 'Aplicada', 'Correção']
const PROOF_STATUSES = ['atribuido', 'em_revisao', 'aprovado', 'impresso', 'aplicado', 'parcialmente_corrigida', 'corrigido']
const ACTIVITY_STEPS = ['Rascunho', 'Finalizada', 'Aplicada', 'Corrigida']
const ACTIVITY_STATUSES = ['rascunho', 'aprovado', 'aplicado', 'corrigido']
// Atividade impressa com cartão-resposta (14/12/2026): ganha a etapa de impressão.
const PRINTED_ACTIVITY_STEPS = ['Rascunho', 'Finalizada', 'Impressa', 'Aplicada', 'Corrigida']
const PRINTED_ACTIVITY_STATUSES = ['rascunho', 'aprovado', 'impresso', 'aplicado', 'corrigido']

export function ReviewProgress({ status, examKind = 'prova', printed = false }: { status: string; examKind?: ExamKind; printed?: boolean }) {
  const isActivity = examKind === 'reforco_enem' || examKind === 'atividade'
  const isPrintedActivity = examKind === 'atividade' && printed
  const steps = isPrintedActivity ? PRINTED_ACTIVITY_STEPS : isActivity ? ACTIVITY_STEPS : PROOF_STEPS
  const statuses = isPrintedActivity ? PRINTED_ACTIVITY_STATUSES : isActivity ? ACTIVITY_STATUSES : PROOF_STATUSES
  // Correção em andamento ainda é a etapa "Aplicada" no fluxo da atividade.
  const current = Math.max(0, statuses.indexOf(isActivity && status === 'parcialmente_corrigida' ? 'aplicado' : status))
  return <ol aria-label="Andamento da avaliação" className={`grid grid-cols-2 gap-2 text-xs ${isPrintedActivity ? 'sm:grid-cols-5' : 'sm:grid-cols-4'} ${isActivity ? '' : 'lg:grid-cols-6'}`}>{steps.map((label, index) => <li key={label} aria-current={index === current ? 'step' : undefined} className={index <= current ? 'font-medium text-harmonia-green' : 'text-content-muted'}>{index + 1}. {label}</li>)}</ol>
}
