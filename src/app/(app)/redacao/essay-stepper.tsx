import Link from 'next/link'

export type EssayStep = 'proposta' | 'folhas' | 'scan' | 'correcao'

const STEPS: Array<{ id: EssayStep; label: string }> = [
  { id: 'proposta', label: 'Proposta' },
  { id: 'folhas', label: 'Turma e folhas' },
  { id: 'scan', label: 'Scan' },
  { id: 'correcao', label: 'Correção' },
]

/** Trilha das etapas da redação: mostra onde a professora está e o que falta. */
export default function EssayStepper({ current, done = [], hrefs = {} }: { current: EssayStep; done?: EssayStep[]; hrefs?: Partial<Record<EssayStep, string>> }) {
  return <nav aria-label="Etapas da redação">
    <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      {STEPS.map((step, index) => {
        const isCurrent = step.id === current
        const isDone = done.includes(step.id) && !isCurrent
        const content = <span className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 ${isCurrent ? 'border-harmonia-green bg-harmonia-green/10 font-semibold' : isDone ? 'border-border' : 'border-dashed border-border text-content-secondary'}`}>
          <span aria-hidden className="font-mono text-xs">{isDone ? '✓' : index + 1}</span>
          {step.label}
          {isCurrent && <span className="sr-only">(etapa atual)</span>}
        </span>
        const href = hrefs[step.id]
        return <li key={step.id} className="flex items-center gap-2">
          {href && !isCurrent ? <Link href={href} className="hover:underline">{content}</Link> : content}
          {index < STEPS.length - 1 && <span aria-hidden className="text-content-secondary">›</span>}
        </li>
      })}
    </ol>
  </nav>
}
