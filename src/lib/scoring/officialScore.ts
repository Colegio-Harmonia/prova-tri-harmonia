// Nota oficial de uma correção, lida de exam_corrections.score_result como foi
// gravada pelo job 'pontuar_prova' (nunca recalculada aqui). Mesma leitura da
// tela Corrigir: prova com itens calibrados do banco ENEM mostra a nota TRI;
// as demais (e a TRI sem item calibrado) mostram o percentual.

export type OfficialScore =
  | { method: 'tri'; score: number; approximate: boolean }
  | { method: 'percentual'; percent: number; decimal: number }

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function percentualOf(value: unknown): OfficialScore | null {
  if (!value || typeof value !== 'object') return null
  const { percent, decimal } = value as { percent?: unknown; decimal?: unknown }
  return finite(percent) && finite(decimal) ? { method: 'percentual', percent, decimal } : null
}

export function officialScoreOf(scoreResult: unknown): OfficialScore | null {
  if (!scoreResult || typeof scoreResult !== 'object') return null
  const score = scoreResult as { method?: unknown; tri?: unknown; percentual?: unknown }
  if (score.method === 'percentual') return percentualOf(scoreResult)
  if (score.method !== 'tri') return null
  const tri = score.tri as { score?: unknown; approximate?: unknown } | null | undefined
  if (tri && finite(tri.score)) return { method: 'tri', score: tri.score, approximate: tri.approximate === true }
  return percentualOf(score.percentual)
}

const percentFormat = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

export function formatOfficialScore(score: OfficialScore | null | undefined): string {
  if (!score) return '—'
  if (score.method === 'tri') return `${Math.round(score.score)} TRI${score.approximate ? ' (aproximada)' : ''}`
  return `${percentFormat.format(score.percent)}%`
}
