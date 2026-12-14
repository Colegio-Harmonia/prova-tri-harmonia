'use client'

import Link from 'next/link'
import { StatTile } from './reportPrimitives'

export type SoloLevelStats = {
  level: string
  itemCount: number
  /** Questões distintas no nível; só existe no SOLO esperado (itemCount conta respostas). */
  questionCount: number | null
  equivalentCorrect: number
  accuracyPercent: number | null
  averageScore: number | null
}
export type SoloDashboardData = {
  expected: {
    summary: { classifiedQuestionCount: number; unclassifiedQuestionCount: number; pendingReviewQuestionCount: number; automaticQuestionCount: number }
    levels: SoloLevelStats[]
  }
  observed: {
    summary: { classifiedAnswerCount: number; suggestedByAiAnswerCount: number; approvedAnswerCount: number; automaticAnswerCount: number; unclassifiedDiscursiveAnswerCount: number }
    levels: SoloLevelStats[]
  }
}
const SOLO_EXPECTED_ORDER = ['UNIESTRUTURAL', 'MULTIESTRUTURAL', 'RELACIONAL', 'ABSTRATO_AMPLIADO']
const SOLO_OBSERVED_ORDER = ['PRE_ESTRUTURAL', 'UNIESTRUTURAL', 'MULTIESTRUTURAL', 'RELACIONAL', 'ABSTRATO_AMPLIADO']
const SOLO_LABELS: Record<string, string> = {
  PRE_ESTRUTURAL: 'Pré-estrutural',
  UNIESTRUTURAL: 'Uniestrutural',
  MULTIESTRUTURAL: 'Multiestrutural',
  RELACIONAL: 'Relacional',
  ABSTRATO_AMPLIADO: 'Abstrato ampliado',
}

function SoloLevelBars({ title, subtitle, levels, order, unit }: { title: string; subtitle: string; levels: SoloLevelStats[]; order: string[]; unit: 'questao' | 'resposta' }) {
  const orderedLevels = order.map((level) => levels.find((stat) => stat.level === level) ?? {
    level,
    itemCount: 0,
    questionCount: null,
    equivalentCorrect: 0,
    accuracyPercent: null,
    averageScore: null,
  })

  // "questao" conta questões distintas (cada uma uma vez, mesmo respondida por
  // vários alunos); "resposta" conta respostas de alunos.
  const countOf = (stat: SoloLevelStats) => (unit === 'questao' ? stat.questionCount ?? stat.itemCount : stat.itemCount)
  const noun = (count: number) => (unit === 'questao' ? (count === 1 ? 'questão' : 'questões') : (count === 1 ? 'resposta' : 'respostas'))
  const total = orderedLevels.reduce((sum, stat) => sum + countOf(stat), 0)

  return (
    <div className="rounded-lg border border-border bg-surface-subtle p-3">
      <p className="text-sm font-semibold text-content-primary">{title}</p>
      <p className="mt-1 text-xs text-content-muted">{subtitle}</p>
      <p className="mt-1 text-[11px] text-content-muted">
        Percentuais sobre {total} {noun(total)} com classificação. A nota média aparece abaixo de cada nível.
      </p>
      <div className="mt-3 space-y-3">
        {orderedLevels.map((stat) => {
          const count = countOf(stat)
          const sharePercent = total > 0 ? Math.round((count / total) * 100) : 0
          return (
            <div key={stat.level}>
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="truncate text-content-secondary">{SOLO_LABELS[stat.level] ?? stat.level}</span>
                <span className="shrink-0 text-content-muted">
                  {sharePercent}% · {count} {noun(count)}
                </span>
              </div>
              <div className="mt-1 h-2 rounded-full bg-surface">
                <div className="h-2 rounded-full bg-harmonia-green" style={{ width: `${sharePercent}%` }} />
              </div>
              {stat.itemCount > 0 && (
                <p className="mt-1 text-[11px] text-content-muted">
                  Nota média {stat.averageScore?.toFixed(1) ?? '—'}
                  {stat.accuracyPercent !== null ? ` (${stat.accuracyPercent}% da nota máxima)` : ''}
                  {unit === 'questao' ? ` · ${stat.itemCount} ${stat.itemCount === 1 ? 'resposta' : 'respostas'} de alunos` : ''}
                </p>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

export default function SoloDashboard({ data, reviewHref }: { data: SoloDashboardData; reviewHref?: string }) {
  const expected = data.expected.summary
  const observed = data.observed.summary
  const pendingQuestions = expected.pendingReviewQuestionCount
  const otherPending = observed.classifiedAnswerCount - observed.suggestedByAiAnswerCount - observed.approvedAnswerCount - observed.automaticAnswerCount

  return (
    <div id="analise-solo" className="scroll-mt-16 rounded border border-border bg-surface p-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-sm font-medium text-content-primary">Análise SOLO</p>
          <p className="mt-1 text-xs text-content-muted">
            Mostra a complexidade planejada nas questões e a classificação da estrutura das respostas discursivas.
          </p>
        </div>
        {reviewHref && (
          <Link prefetch={false} href={reviewHref} className="inline-flex min-h-10 items-center rounded border border-border px-3 py-2 text-sm font-semibold text-content-primary hover:bg-surface-subtle">
            Abrir revisão opcional do SOLO
          </Link>
        )}
      </div>

      <div className="mt-4 rounded border border-status-info-border bg-status-info-surface p-3 text-sm text-status-info-content">
        <p className="font-semibold">Como interpretar</p>
        <p className="mt-2 text-xs">Pré-estrutural: resposta sem compreensão identificável. Uniestrutural: usa um aspecto relevante. Multiestrutural: reúne vários aspectos ainda separados. Relacional: conecta os aspectos em uma explicação coerente. Abstrato ampliado: generaliza, transfere ou formula novas relações.</p>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        <StatTile label="Questões com nível planejado" value={expected.classifiedQuestionCount} />
        <StatTile label="Questões com nível provisório" value={pendingQuestions} />
        <StatTile label="Questões sem classificação SOLO" value={expected.unclassifiedQuestionCount} />
        <StatTile label="Discursivas com classificação SOLO" value={observed.classifiedAnswerCount} />
        <StatTile label="Discursivas sem classificação SOLO" value={observed.unclassifiedDiscursiveAnswerCount} />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="space-y-3">
          {expected.automaticQuestionCount > 0 && (
            <p className="rounded border border-border bg-surface-subtle p-3 text-xs text-content-secondary">
              Questões classificadas automaticamente pela IA <strong>{expected.automaticQuestionCount}</strong>
            </p>
          )}
          {pendingQuestions > 0 && (
            <p className="rounded border border-status-warning-border bg-status-warning-surface p-3 text-xs text-status-warning-content">
              Os níveis provisórios ficam fora da distribuição até serem substituídos por uma classificação automática ou revisada.
            </p>
          )}
          {expected.classifiedQuestionCount > 0 ? (
            <SoloLevelBars
              title="Complexidade planejada nas questões"
              subtitle="Mostra o nível de organização do conhecimento exigido pela questão, tanto objetiva quanto discursiva."
              levels={data.expected.levels}
              order={SOLO_EXPECTED_ORDER}
              unit="questao"
            />
          ) : (
            <p className="rounded bg-surface-subtle px-3 py-2 text-xs text-content-muted">Ainda não há níveis planejados disponíveis para exibir neste recorte.</p>
          )}
        </div>

        <div className="space-y-3">
          {observed.classifiedAnswerCount > 0 && (
            <ul className="rounded border border-border bg-surface-subtle p-3 text-xs text-content-secondary">
              <li><strong>{observed.automaticAnswerCount}</strong> classificações automáticas da IA</li>
              <li><strong>{observed.approvedAnswerCount}</strong> classificações aprovadas por pessoa</li>
              {observed.suggestedByAiAnswerCount > 0 && <li><strong>{observed.suggestedByAiAnswerCount}</strong> sugestões anteriores ao fluxo automático</li>}
              {otherPending > 0 && <li><strong>{otherPending}</strong> outras classificações sem aprovação</li>}
            </ul>
          )}
          {observed.classifiedAnswerCount > 0 ? (
            <SoloLevelBars
              title="Classificação SOLO das respostas discursivas"
              subtitle="Os níveis são atribuídos com base em como os alunos organizaram suas respostas escritas."
              levels={data.observed.levels}
              order={SOLO_OBSERVED_ORDER}
              unit="resposta"
            />
          ) : (
            <p className="rounded bg-surface-subtle px-3 py-2 text-xs text-content-muted">Nenhuma resposta discursiva possui análise de complexidade nesta amostra.</p>
          )}
        </div>
      </div>
    </div>
  )
}

