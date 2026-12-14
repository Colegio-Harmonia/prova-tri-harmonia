/**
 * Estilo das camadas de correção. Sem dependências de servidor: usado na tela.
 * As cores pintam sobre o papel branco do scan, por isso são fixas; a forma
 * (sublinhado, círculo, caixa) mantém a leitura em impressão preto e branco.
 */
export const MARK_STYLE = {
  ortografia: { label: 'Ortografia e acentuação', fill: 'rgba(229,57,53,0.22)', stroke: '#d32f2f', shape: 'wavy' },
  pontuacao: { label: 'Pontuação e gramática', fill: 'rgba(245,124,0,0.18)', stroke: '#e65100', shape: 'ellipse' },
  conectivo: { label: 'Conectivo adequado', fill: 'rgba(46,160,67,0.18)', stroke: '#2e7d32', shape: 'box' },
  conectivo_inadequado: { label: 'Conectivo inadequado', fill: 'rgba(255,179,0,0.35)', stroke: '#a86a00', shape: 'strike' },
  argumento: { label: 'Tese e argumentos', fill: 'rgba(30,136,229,0.20)', stroke: '#1565c0', shape: 'highlight' },
  repertorio: { label: 'Repertório', fill: 'rgba(142,36,170,0.18)', stroke: '#7b1fa2', shape: 'double' },
  intervencao: { label: 'Intervenção', fill: 'rgba(0,151,167,0.22)', stroke: '#00838f', shape: 'highlight' },
} as const

export type MarkCategoryKey = keyof typeof MARK_STYLE
export const MARK_CATEGORY_KEYS = Object.keys(MARK_STYLE) as MarkCategoryKey[]
