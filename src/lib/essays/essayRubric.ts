import { classifyEssaySkill, ESSAY_CRITERIA, type BnccSkillLookup, type ClassifiedEssaySkill, type EssayCriterion } from './essaySkillClassifier'

export type EssaySegment = 'anos-finais' | 'ensino-medio'

/** Uma unidade do planejamento aprovado, já reduzida ao que a redação precisa. */
export type PlannedEssayUnit = {
  bimester: number
  unitTitle: string
  skillCodes: string[]
  /** Ensino Médio: habilidades ENEM "C6:H18", uma por linha. */
  enemSkills?: string | null
}

export const ESSAY_CRITERION_LABELS: Record<EssayCriterion, { label: string; enemMirror: string }> = {
  proposta_genero: { label: 'Proposta e gênero', enemMirror: 'C2' },
  organizacao: { label: 'Organização e progressão', enemMirror: 'C3' },
  coesao: { label: 'Coesão', enemMirror: 'C4' },
  norma_padrao: { label: 'Norma-padrão', enemMirror: 'C1' },
  desenvolvimento: { label: 'Autoria e desenvolvimento', enemMirror: 'C3 e C5' },
}

/** Matriz de referência da redação do ENEM (INEP): 5 competências, 0 a 200 em passos de 40. */
export const ENEM_ESSAY_COMPETENCIES = [
  { id: 'C1', label: 'Domínio da modalidade escrita formal da língua portuguesa' },
  { id: 'C2', label: 'Compreensão da proposta e aplicação de conceitos de várias áreas, dentro do tipo dissertativo-argumentativo' },
  { id: 'C3', label: 'Seleção, relação, organização e interpretação de informações em defesa de um ponto de vista' },
  { id: 'C4', label: 'Conhecimento dos mecanismos linguísticos necessários para a construção da argumentação' },
  { id: 'C5', label: 'Proposta de intervenção para o problema abordado, respeitando os direitos humanos' },
] as const
export const ENEM_ESSAY_LEVELS = [0, 40, 80, 120, 160, 200] as const

export type FundamentalCriterion = {
  criterion: EssayCriterion
  label: string
  enemMirror: string
  /** Sem habilidade pontuada até o bimestre, o critério só gera marcas formativas. */
  scored: boolean
  scoredSkills: ClassifiedEssaySkill[]
  observedSkills: ClassifiedEssaySkill[]
}

export type FundamentalEssayRubric = {
  kind: 'fundamental'
  gradeYear: number
  bimester: number
  maxLevel: 4
  criteria: FundamentalCriterion[]
  processSkills: ClassifiedEssaySkill[]
  outOfScopeSkills: ClassifiedEssaySkill[]
}

export type EnemEssayRubric = {
  kind: 'enem'
  gradeYear: number
  bimester: number
  competencies: typeof ENEM_ESSAY_COMPETENCIES
  levels: typeof ENEM_ESSAY_LEVELS
  /** Habilidades ENEM planejadas até o bimestre: contexto pedagógico, não pontuam a redação. */
  plannedEnemSkills: string[]
}

export type EssayRubric = FundamentalEssayRubric | EnemEssayRubric

export class EssayRubricError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EssayRubricError'
  }
}

function uniqueCodesUpTo(units: PlannedEssayUnit[], bimester: number) {
  const codes = new Set<string>()
  for (const unit of units) {
    if (unit.bimester > bimester) continue
    for (const code of unit.skillCodes) codes.add(code.trim().toUpperCase())
  }
  return [...codes].sort()
}

export function parseEnemSkillLines(raw: string | null | undefined): string[] {
  if (!raw) return []
  return raw.split(/\n|;/).map((line) => line.trim().match(/^C\d{1,2}:H\d{1,2}/i)?.[0]?.toUpperCase()).filter((code): code is string => Boolean(code))
}

/**
 * Monta a régua de uma redação a partir do planejamento aprovado até o
 * bimestre da proposta. 6º ao 9º: critérios alimentados pelas habilidades
 * BNCC planejadas. Ensino Médio: competências do INEP, fixas.
 */
export function buildEssayRubric(
  input: { segment: EssaySegment; gradeYear: number; bimester: number; units: PlannedEssayUnit[] },
  lookup?: BnccSkillLookup,
): EssayRubric {
  const { segment, gradeYear, bimester, units } = input
  if (!Number.isInteger(bimester) || bimester < 1 || bimester > 4) throw new EssayRubricError('Bimestre deve estar entre 1 e 4.')

  if (segment === 'ensino-medio') {
    if (gradeYear < 1 || gradeYear > 3) throw new EssayRubricError('Ensino Médio vai da 1ª à 3ª série.')
    const plannedEnemSkills = [...new Set(units.filter((unit) => unit.bimester <= bimester).flatMap((unit) => parseEnemSkillLines(unit.enemSkills)))].sort()
    return { kind: 'enem', gradeYear, bimester, competencies: ENEM_ESSAY_COMPETENCIES, levels: ENEM_ESSAY_LEVELS, plannedEnemSkills }
  }

  if (gradeYear < 6 || gradeYear > 9) throw new EssayRubricError('A Matriz Harmonia de Redação cobre do 6º ao 9º ano.')
  const classified = uniqueCodesUpTo(units, bimester).map((code) => classifyEssaySkill(code, lookup))
  const criteria = ESSAY_CRITERIA.map((criterion): FundamentalCriterion => {
    const scoredSkills = classified.filter((skill) => skill.skillClass === 'pontuada' && skill.criteria.includes(criterion))
    const observedSkills = classified.filter((skill) => skill.skillClass === 'observada' && skill.criteria.includes(criterion))
    return { criterion, ...ESSAY_CRITERION_LABELS[criterion], scored: scoredSkills.length > 0, scoredSkills, observedSkills }
  })
  return {
    kind: 'fundamental',
    gradeYear,
    bimester,
    maxLevel: 4,
    criteria,
    processSkills: classified.filter((skill) => skill.skillClass === 'processo'),
    outOfScopeSkills: classified.filter((skill) => skill.skillClass === 'fora'),
  }
}

/**
 * Nota de boletim (0 a 10, uma casa). Fundamental: soma dos níveis dos
 * critérios pontuados sobre o máximo possível. ENEM: total sobre 1000.
 */
export function essayReportCardGrade(rubric: EssayRubric, levels: Partial<Record<string, number>>): number {
  if (rubric.kind === 'enem') {
    let total = 0
    for (const competency of rubric.competencies) {
      const level = levels[competency.id]
      if (level === undefined || !(ENEM_ESSAY_LEVELS as readonly number[]).includes(level)) throw new EssayRubricError(`Nível inválido para ${competency.id}.`)
      total += level
    }
    return Math.round(total / 100 * 10) / 10
  }
  const scored = rubric.criteria.filter((criterion) => criterion.scored)
  if (!scored.length) throw new EssayRubricError('Nenhum critério tem habilidade planejada até este bimestre.')
  let sum = 0
  for (const criterion of scored) {
    const level = levels[criterion.criterion]
    if (level === undefined || !Number.isInteger(level) || level < 0 || level > rubric.maxLevel) throw new EssayRubricError(`Nível inválido para ${criterion.label}.`)
    sum += level
  }
  return Math.round(sum / (scored.length * rubric.maxLevel) * 100) / 10
}
