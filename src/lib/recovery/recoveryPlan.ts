// Regra pura da prova de recuperação individualizada (18/11/2026).
//
// 1. O período é escolhido pelo professor: um bimestre, um semestre (1º =
//    bimestres 1-2, 2º = 3-4; o colégio é semestral) ou o ano todo. Em semestre
//    e ano, as evidências dos bimestres do período somam numa leitura só por
//    habilidade (um código retomado no 2º bimestre conta junto com o do 1º).
// 2. Entram na prova só as habilidades "em desenvolvimento": aproveitamento
//    abaixo de 60% com pelo menos 3 questões avaliadas (MASTERY_RULES). Com
//    menos de 3 questões a leitura é "evidência insuficiente": a habilidade
//    não entra e aparece como aviso para o professor.
//    Exceção (26/11/2026, lote 7): se o aluno não tem NENHUMA habilidade fraca
//    com amostra suficiente (ex.: só uma prova corrigida no semestre, uma
//    questão por habilidade), entram as de amostra pequena abaixo de 60%,
//    marcadas `smallSample` para o professor conferir na matriz. Sem isso o
//    lote inteiro ficava "sem habilidades" e nada era gerado.
// 3. As questões são distribuídas entre as habilidades fracas: no mínimo uma
//    por habilidade, o restante proporcional à distância até 60% (quem está
//    mais longe recebe mais). Se houver mais habilidades que questões, ficam
//    as de menor aproveitamento.
// 4. Aluno que FALTOU à prova de um bimestre do período (30/11/2026, lotes 6
//    e 28, prof. Luiz): sem correção não há como medir habilidade, então ele
//    precisa fazer a prova daquele bimestre. Entra um marcador
//    `missedBimester` na lista de fracas e todos os capítulos planejados do
//    bimestre recebem peso de habilidade a 0%. Funciona mesmo quando o
//    planejamento não tem BNCC (Inglês dos anos iniciais).
// 5. Diagnóstico por CONTEÚDO (30/11/2026, Inglês 4º B e 2º EM): Inglês dos
//    anos iniciais não tem BNCC, e no 2º EM o planejamento não lista os
//    códigos da prova. Questão cujo código não está planejado no período
//    conta para o capítulo de onde saiu (`curriculumSnapshot.unitTitle`);
//    capítulo abaixo de 60% entra como `chapterRowIndex`, com o déficit como
//    peso. Menos de 3 questões no capítulo fica marcado `smallSample`.

import { MASTERY_RULES, type MasteryEvidenceItem, type PlannedMasterySkill, type StudentMasteryRow } from '@/lib/curriculum/studentMastery'
import type { RecoveryContentPlanItem, RecoverySkill } from '@/db/schema'

/** bimester 0 representa o ano todo dentro do cálculo de domínio. */
export const YEAR_SCOPE_BIMESTER = 0

// Mesma faixa da tela Gerar prova (o job gerar_prova exige 10 a 30).
export const RECOVERY_RULES = {
  minQuestions: 10,
  maxQuestions: 30,
  defaultQuestions: 12,
  defaultObjectivePercentage: 70,
} as const

/** Período do lote: bimestre, semestre ou (os dois nulos) ano todo. */
export type RecoveryPeriod = { bimester: number | null; semester?: number | null }

/** Bimestres cobertos pelo período; null = todos (ano todo). */
export function periodBimesters(period: RecoveryPeriod): number[] | null {
  if (period.bimester) return [period.bimester]
  if (period.semester) return [period.semester * 2 - 1, period.semester * 2]
  return null
}

/** Recorta pelo período; em semestre e ano, funde os bimestres numa leitura só. */
export function evidenceForPeriod<T extends MasteryEvidenceItem>(evidence: T[], period: RecoveryPeriod): T[] {
  if (period.bimester) return evidence.filter((item) => item.bimester === period.bimester)
  const bimesters = periodBimesters(period)
  return evidence.filter((item) => !bimesters || bimesters.includes(item.bimester)).map((item) => ({ ...item, bimester: YEAR_SCOPE_BIMESTER }))
}

/** Mesmo recorte para as habilidades planejadas, sem repetir código ao fundir bimestres. */
export function plannedForPeriod(planned: PlannedMasterySkill[], period: RecoveryPeriod): PlannedMasterySkill[] {
  if (period.bimester) return planned.filter((skill) => skill.bimester === period.bimester)
  const bimesters = periodBimesters(period)
  const seen = new Map<string, PlannedMasterySkill>()
  for (const skill of planned) {
    if (bimesters && !bimesters.includes(skill.bimester)) continue
    const code = skill.code.trim().toUpperCase()
    if (!seen.has(code)) seen.set(code, { ...skill, bimester: YEAR_SCOPE_BIMESTER })
  }
  return [...seen.values()]
}

function toRecoverySkill(row: StudentMasteryRow): RecoverySkill {
  return { code: row.code, description: row.description, masteryPercent: row.masteryPercent, itemCount: row.itemCount }
}

export function selectRecoverySkills(rows: StudentMasteryRow[]): { weak: RecoverySkill[]; insufficient: RecoverySkill[] } {
  const byPercent = (a: RecoverySkill, b: RecoverySkill) => (a.masteryPercent ?? 0) - (b.masteryPercent ?? 0) || a.code.localeCompare(b.code)
  const weak = rows.filter((row) => row.level === 'em_desenvolvimento').map(toRecoverySkill).sort(byPercent)
  const insufficient = rows.filter((row) => row.level === 'evidencia_insuficiente').map(toRecoverySkill).sort(byPercent)
  if (weak.length) return { weak, insufficient }
  const isBelow = (skill: RecoverySkill) => skill.itemCount > 0 && skill.masteryPercent !== null && skill.masteryPercent < MASTERY_RULES.nearMasteryPercent
  return {
    weak: insufficient.filter(isBelow).map((skill) => ({ ...skill, smallSample: true })),
    insufficient: insufficient.filter((skill) => !isBelow(skill)),
  }
}

/** Peso de uma habilidade fraca: distância até 60% ("próximo do domínio"); nunca zero. */
function deficit(skill: RecoverySkill) {
  return Math.max(1, MASTERY_RULES.nearMasteryPercent - (skill.masteryPercent ?? 0))
}

/**
 * Reparte `total` entre itens já ordenados por prioridade: no mínimo um por
 * item, o resto proporcional ao peso (maior resto; empate fica com o item
 * que vem antes). Com mais itens que o total, ficam os primeiros.
 */
function distributeByWeight<T>(items: Array<{ item: T; weight: number }>, total: number): Array<{ item: T; count: number }> {
  if (!items.length || total < 1) return []
  const kept = items.slice(0, total)
  const remaining = total - kept.length
  const totalWeight = kept.reduce((sum, entry) => sum + entry.weight, 0)
  const exact = kept.map((entry) => (remaining * entry.weight) / totalWeight)
  const extra = exact.map(Math.floor)
  let leftover = remaining - extra.reduce((sum, value) => sum + value, 0)
  const order = exact.map((value, index) => ({ index, rest: value - Math.floor(value) })).sort((a, b) => b.rest - a.rest || a.index - b.index)
  for (const { index } of order) {
    if (leftover <= 0) break
    extra[index]! += 1
    leftover -= 1
  }
  return kept.map((entry, index) => ({ item: entry.item, count: 1 + extra[index]! }))
}

export function distributeRecoveryQuestions(weak: RecoverySkill[], questionCount: number): Array<{ code: string; questionCount: number }> {
  return distributeByWeight(weak.map((skill) => ({ item: skill.code, weight: deficit(skill) })), questionCount).map(({ item, count }) => ({ code: item, questionCount: count }))
}

export type RecoveryUnit = { rowIndex: number; codes: string[]; bimester?: number | null; title?: string }

export function isChapterSkill(skill: RecoverySkill) {
  return typeof skill.chapterRowIndex === 'number'
}

export function normalizeChapterTitle(title: string) {
  return title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’`´]/g, "'").replace(/\s+/g, ' ').trim().toLocaleLowerCase('pt-BR')
}

/** Pontos de um aluno num capítulo (questões sem BNCC planejada no período). */
export type ChapterEvidence = { title: string; bimester: number; earnedPoints: number; possiblePoints: number; questions: number }

/**
 * Capítulos do período em que o aluno ficou abaixo de 60%. Casa pelo título
 * do capítulo (e pelo bimestre, quando o capítulo tem um); capítulo da prova
 * que o planejamento do período não tem fica de fora.
 */
export function selectWeakChapters(units: RecoveryUnit[], evidence: ChapterEvidence[]): RecoverySkill[] {
  const totals = new Map<number, { unit: RecoveryUnit; earned: number; possible: number; questions: number }>()
  for (const item of evidence) {
    const title = normalizeChapterTitle(item.title)
    const unit = units.find((candidate) => candidate.title && normalizeChapterTitle(candidate.title) === title && (candidate.bimester == null || candidate.bimester === item.bimester))
    if (!unit) continue
    const current = totals.get(unit.rowIndex) ?? { unit, earned: 0, possible: 0, questions: 0 }
    current.earned += item.earnedPoints
    current.possible += item.possiblePoints
    current.questions += item.questions
    totals.set(unit.rowIndex, current)
  }
  return [...totals.values()]
    .filter((total) => total.possible > 0)
    .map((total) => ({ ...total, percent: Math.round((total.earned / total.possible) * 1000) / 10 }))
    .filter((total) => total.percent < MASTERY_RULES.nearMasteryPercent)
    .sort((a, b) => a.percent - b.percent || a.unit.rowIndex - b.unit.rowIndex)
    .map((total) => ({
      code: `CAP-${total.unit.rowIndex}`,
      description: total.unit.title ?? null,
      masteryPercent: total.percent,
      itemCount: total.questions,
      chapterRowIndex: total.unit.rowIndex,
      ...(total.questions < MASTERY_RULES.minItemsForReading ? { smallSample: true } : {}),
    }))
}

/** Marcador de "faltou à prova do bimestre": entra todo o conteúdo planejado do bimestre. */
export function missedExamSkill(bimester: number): RecoverySkill {
  return {
    code: `FALTOU-${bimester}BIM`,
    description: `Faltou à prova do ${bimester}º bimestre: entra todo o conteúdo planejado do bimestre.`,
    masteryPercent: null,
    itemCount: 0,
    missedBimester: bimester,
  }
}

export function isMissedExamSkill(skill: RecoverySkill) {
  return typeof skill.missedBimester === 'number'
}

/** Códigos BNCC de verdade (sem marcadores de falta nem capítulos), para o foco da geração. */
export function focusCodesFor(skills: RecoverySkill[]) {
  return skills.filter((skill) => !isMissedExamSkill(skill) && !isChapterSkill(skill)).map((skill) => skill.code)
}

/**
 * Matriz por capítulo do aluno (a "Distribuição planejada por capítulo" da
 * Gerar prova). Entram os capítulos do período que trabalham alguma
 * habilidade fraca; o peso do capítulo é a soma dos déficits das fracas que
 * ele tem (uma habilidade presente em dois capítulos divide o peso). Fracas
 * que nenhum capítulo do período planeja voltam em `unplannedCodes`.
 * Capítulo de bimestre em que o aluno faltou à prova soma o peso de uma
 * habilidade a 0% (capítulo sem bimestre conta como do bimestre faltado);
 * capítulo fraco do diagnóstico por conteúdo soma o próprio déficit.
 */
export function buildRecoveryContentPlan(units: RecoveryUnit[], weak: RecoverySkill[], questionCount: number): { contentPlan: RecoveryContentPlanItem[]; unplannedCodes: string[] } {
  const missedBimesters = new Set(weak.filter(isMissedExamSkill).map((skill) => skill.missedBimester!))
  const weakChapters = new Map(weak.filter(isChapterSkill).map((skill) => [skill.chapterRowIndex!, skill]))
  const weakByCode = new Map(weak.filter((skill) => !isMissedExamSkill(skill) && !isChapterSkill(skill)).map((skill) => [skill.code.toUpperCase(), skill]))
  const unitsByCode = new Map<string, number>()
  for (const unit of units) for (const code of new Set(unit.codes.map((value) => value.toUpperCase()))) if (weakByCode.has(code)) unitsByCode.set(code, (unitsByCode.get(code) ?? 0) + 1)
  const missedWeight = MASTERY_RULES.nearMasteryPercent
  const weighted = units.map((unit) => {
    const codes = [...new Set(unit.codes.map((value) => value.toUpperCase()))].filter((code) => weakByCode.has(code))
    const missed = missedBimesters.size > 0 && (unit.bimester == null || missedBimesters.has(unit.bimester))
    const chapter = weakChapters.get(unit.rowIndex)
    return { item: unit.rowIndex, weight: codes.reduce((sum, code) => sum + deficit(weakByCode.get(code)!) / unitsByCode.get(code)!, 0) + (missed ? missedWeight : 0) + (chapter ? deficit(chapter) : 0) }
  }).filter((entry) => entry.weight > 0)
    // Mais pesado primeiro; empate na ordem do planejamento.
    .sort((a, b) => b.weight - a.weight || a.item - b.item)
  const contentPlan = distributeByWeight(weighted, questionCount)
    .map(({ item, count }) => ({ unitRowIndex: item, questionCount: count, priority: 'alta' as const, visualAid: 'auto' as const }))
    .sort((a, b) => a.unitRowIndex - b.unitRowIndex)
  return { contentPlan, unplannedCodes: [...weakByCode.keys()].filter((code) => !unitsByCode.has(code)) }
}

/** Valida a matriz ajustada pelo professor contra os capítulos do período e o total do lote. */
export function validateRecoveryContentPlan(plan: RecoveryContentPlanItem[], unitRowIndexes: number[], total: number): string | null {
  const known = new Set(unitRowIndexes)
  const positive = plan.filter((item) => item.questionCount > 0)
  if (!positive.length) return 'A matriz precisa de ao menos um capítulo com questão.'
  if (positive.some((item) => !known.has(item.unitRowIndex))) return 'A matriz tem capítulo que não pertence ao planejamento do período.'
  if (new Set(positive.map((item) => item.unitRowIndex)).size !== positive.length) return 'Cada capítulo pode aparecer uma vez na matriz.'
  const sum = positive.reduce((acc, item) => acc + item.questionCount, 0)
  if (sum !== total) return `A matriz soma ${sum} questão(ões); o lote pede ${total}.`
  return null
}

export function periodLabel(bimester: number | null, semester?: number | null) {
  if (bimester) return `${bimester}º bimestre`
  if (semester) return `${semester}º semestre`
  return 'Ano todo'
}
