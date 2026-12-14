import { getOfficialBnccSkill } from '@/lib/curriculum/officialBncc'

/**
 * Critérios da Matriz Harmonia de Redação (6º ao 9º ano). Cada um espelha uma
 * competência do ENEM para manter a continuidade até o Ensino Médio.
 */
export const ESSAY_CRITERIA = ['proposta_genero', 'organizacao', 'coesao', 'norma_padrao', 'desenvolvimento'] as const
export type EssayCriterion = (typeof ESSAY_CRITERIA)[number]

/**
 * - `pontuada`: a redação mostra a habilidade sendo usada; entra no nível do critério.
 * - `observada`: aparece "em textos lidos ou de produção própria"; vira marca formativa, sem nota.
 * - `processo`: planejar/revisar/reescrever; avaliada comparando versões, fora dos critérios.
 * - `fora`: leitura, oralidade, planejamento prévio ou texto multissemiótico.
 */
export type EssaySkillClass = 'pontuada' | 'observada' | 'processo' | 'fora'

export type ClassifiedEssaySkill = {
  code: string
  text: string | null
  skillClass: EssaySkillClass
  criteria: EssayCriterion[]
  reason: string
}

export type BnccSkillLookup = (code: string) => { text: string; practice: string | null } | null

const LP_FUNDAMENTAL_CODE = /^EF\d{2}LP\d{2}$/

/** Produções que não cabem numa folha de redação manuscrita com linhas. */
const NON_ESSAY_PRODUCTION = /(v[ií]deo|vlog|podcast|roteiro|apresenta[çc][õo]es orais|publicit[áa]ri|poema|versos|texto teatral|infogr[áa]fico|fotodenúncia|fotorreportage)/i
/** Quando o início da habilidade já nomeia um gênero escrito, ela vale para a redação mesmo citando mídias. */
const WRITTEN_GENRE_LEAD = /(not[íi]cia|reportagem|resenha|conto|cr[ôo]nica|narrativa|resumo|artigo|textos em diferentes g[êe]neros|reivindicat[óo]ri|divulga[çc][ãa]o do conhecimento)/i
const PLANNING_ONLY =/^(planejar|realizar levantamento|realizar enquetes|divulgar|contribuir)/i
const PROCESS_SKILL = /^(engajar-se|revisar\/editar)/i

/** Verbos que pedem uso na escrita do próprio aluno. */
const USE_VERB = /^(utilizar|empregar|escrever|pontuar|fazer uso)|^(analisar|reconhecer|identificar) e utilizar|^utilizar e perceber/i
const OWN_PRODUCTION = /(de produ[çc][ãa]o pr[óo]pria|em produ[çc][õo]es pr[óo]prias)/i

const CRITERION_PATTERNS: Array<{ criterion: EssayCriterion; pattern: RegExp }> = [
  { criterion: 'organizacao', pattern: /(organiza[çc][ãa]o t[óo]pica|progress[ãa]o tem[áa]tica|forma(s)? de composi[çc][ãa]o|composicional)/i },
  { criterion: 'coesao', pattern: /(coes[ãa]o|articulador|conectiv|conjun[çc]|retomadas? anaf[óo]ric|substitui[çc][õo]es lexicais)/i },
  { criterion: 'norma_padrao', pattern: /(ortogr|pontua|pontuar|concord[âa]ncia|reg[êe]ncia|norma-padr[ãa]o|tempos verbais|acentua|crase|coloca[çc][ãa]o pronominal|conhecimentos lingu[íi]sticos e gramaticais)/i },
  { criterion: 'desenvolvimento', pattern: /(outras vozes|cita[çc][ãa]o literal)/i },
]

function defaultLookup(code: string) {
  const skill = getOfficialBnccSkill(code)
  if (!skill) return null
  const nomes = (skill.record as { organizacao?: { nomes?: { praticaLinguagem?: unknown } } }).organizacao?.nomes
  const practice = typeof nomes?.praticaLinguagem === 'string' ? nomes.praticaLinguagem : null
  return { text: skill.text, practice }
}

function criteriaFor(text: string): EssayCriterion[] {
  return CRITERION_PATTERNS.filter(({ pattern }) => pattern.test(text)).map(({ criterion }) => criterion)
}

/**
 * Decide, só pelo texto oficial da BNCC, como uma habilidade planejada de
 * Língua Portuguesa entra na correção de uma redação do 6º ao 9º ano.
 */
export function classifyEssaySkill(rawCode: string, lookup: BnccSkillLookup = defaultLookup): ClassifiedEssaySkill {
  const code = rawCode.trim().toUpperCase()
  if (!LP_FUNDAMENTAL_CODE.test(code)) {
    return { code, text: null, skillClass: 'fora', criteria: [], reason: 'Não é habilidade de Língua Portuguesa do Ensino Fundamental.' }
  }
  const skill = lookup(code)
  if (!skill) return { code, text: null, skillClass: 'fora', criteria: [], reason: 'Código não encontrado na BNCC oficial.' }
  const { text, practice } = skill
  const practiceName = practice ?? ''

  if (/produ[çc][ãa]o de textos/i.test(practiceName)) {
    if (PROCESS_SKILL.test(text)) return { code, text, skillClass: 'processo', criteria: [], reason: 'Planejar, revisar e reescrever: avaliada na reescrita.' }
    if (PLANNING_ONLY.test(text)) return { code, text, skillClass: 'fora', criteria: [], reason: 'Etapa anterior à escrita; não aparece no texto final.' }
    const lead = text.slice(0, 40)
    if (NON_ESSAY_PRODUCTION.test(lead) || (NON_ESSAY_PRODUCTION.test(text) && !WRITTEN_GENRE_LEAD.test(text.slice(0, 120)))) {
      return { code, text, skillClass: 'fora', criteria: [], reason: 'Produção multissemiótica ou oral, fora da folha de redação.' }
    }
    return { code, text, skillClass: 'pontuada', criteria: ['proposta_genero', 'desenvolvimento'], reason: 'Produção de texto escrito: adequação ao gênero e desenvolvimento.' }
  }

  if (/an[áa]lise lingu[íi]stica/i.test(practiceName)) {
    const criteria = criteriaFor(text)
    if (!criteria.length) return { code, text, skillClass: 'fora', criteria: [], reason: 'Análise linguística sem efeito observável na redação.' }
    if (USE_VERB.test(text)) return { code, text, skillClass: 'pontuada', criteria, reason: 'Pede uso na escrita do próprio aluno.' }
    if (OWN_PRODUCTION.test(text)) return { code, text, skillClass: 'observada', criteria, reason: 'Pede identificar na produção própria; marca formativa.' }
    return { code, text, skillClass: 'fora', criteria: [], reason: 'Habilidade de análise em textos lidos.' }
  }

  return { code, text, skillClass: 'fora', criteria: [], reason: `Prática "${practiceName || 'desconhecida'}" não é avaliada pela redação.` }
}
