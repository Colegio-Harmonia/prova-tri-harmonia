import { describe, expect, it } from 'vitest'
import planning2026 from './__fixtures__/lpPlanning2026.json'
import { classifyEssaySkill } from './essaySkillClassifier'
import { buildEssayRubric, essayReportCardGrade, parseEnemSkillLines, type EssaySegment, type PlannedEssayUnit } from './essayRubric'

type FixtureUnit = PlannedEssayUnit & { segment: EssaySegment; gradeYear: number; subject: string }
const units = planning2026.units as FixtureUnit[]
const unitsFor = (segment: EssaySegment, gradeYear: number) => units.filter((unit) => unit.segment === segment && unit.gradeYear === gradeYear)
const codes = (skills: Array<{ code: string }>) => skills.map((skill) => skill.code)

describe('classifyEssaySkill (BNCC oficial)', () => {
  it.each([
    ['EF67LP32', 'pontuada', ['norma_padrao']],
    ['EF67LP33', 'pontuada', ['norma_padrao']],
    ['EF08LP04', 'pontuada', ['norma_padrao']],
    ['EF89LP29', 'pontuada', ['organizacao', 'coesao']],
    ['EF67LP25', 'pontuada', ['organizacao', 'coesao']],
    ['EF69LP43', 'pontuada', ['desenvolvimento']],
    ['EF67LP30', 'pontuada', ['proposta_genero', 'desenvolvimento']],
    ['EF69LP36', 'pontuada', ['proposta_genero', 'desenvolvimento']],
    ['EF09LP08', 'observada', ['coesao']],
    ['EF08LP07', 'observada', ['norma_padrao']],
    ['EF69LP51', 'processo', []],
    ['EF69LP08', 'processo', []],
    ['EF67LP09', 'fora', []],
    ['EF69LP37', 'fora', []],
    ['EF67LP31', 'fora', []],
    ['EF69LP50', 'fora', []],
    ['EF69LP06', 'pontuada', ['proposta_genero', 'desenvolvimento']],
    ['EF06LP04', 'fora', []],
  ])('%s → %s', (code, skillClass, criteria) => {
    const result = classifyEssaySkill(code)
    expect(result.skillClass).toBe(skillClass)
    expect(result.criteria).toEqual(criteria)
  })

  it('ignora código que não é de LP do Fundamental', () => {
    expect(classifyEssaySkill('EM13LP07').skillClass).toBe('fora')
    expect(classifyEssaySkill('EF06MA01').skillClass).toBe('fora')
  })

  it('usa o lookup injetado em vez da base oficial', () => {
    const result = classifyEssaySkill('EF99LP99', () => ({ text: 'Utilizar conectivos adequados.', practice: 'Análise linguística/semiótica' }))
    expect(result).toMatchObject({ skillClass: 'pontuada', criteria: ['coesao'] })
  })
})

describe('buildEssayRubric com o planejamento 2026 de produção', () => {
  it('6º ano no 4º bimestre: coesão e organização ficam só formativas', () => {
    const rubric = buildEssayRubric({ segment: 'anos-finais', gradeYear: 6, bimester: 4, units: unitsFor('anos-finais', 6) })
    if (rubric.kind !== 'fundamental') throw new Error('esperava fundamental')
    const scored = Object.fromEntries(rubric.criteria.map((criterion) => [criterion.criterion, criterion.scored]))
    expect(scored).toEqual({ proposta_genero: true, organizacao: false, coesao: false, norma_padrao: true, desenvolvimento: true })
    expect(codes(rubric.criteria.find((criterion) => criterion.criterion === 'norma_padrao')!.scoredSkills)).toEqual(['EF06LP06', 'EF06LP11', 'EF67LP32'])
    expect(codes(rubric.processSkills)).toEqual(['EF69LP51'])
  })

  it('9º ano: o 3º bimestre não enxerga habilidades planejadas só no 4º', () => {
    const third = buildEssayRubric({ segment: 'anos-finais', gradeYear: 9, bimester: 3, units: unitsFor('anos-finais', 9) })
    const fourth = buildEssayRubric({ segment: 'anos-finais', gradeYear: 9, bimester: 4, units: unitsFor('anos-finais', 9) })
    if (third.kind !== 'fundamental' || fourth.kind !== 'fundamental') throw new Error('esperava fundamental')
    const coesao = (rubric: typeof third) => rubric.criteria.find((criterion) => criterion.criterion === 'coesao')!
    expect(coesao(third).scored).toBe(false)
    expect(codes(coesao(third).observedSkills)).toEqual(['EF09LP08'])
    expect(codes(coesao(fourth).scoredSkills)).toEqual(['EF89LP29'])
    expect(fourth.criteria.every((criterion) => criterion.scored)).toBe(true)
  })

  it('Ensino Médio usa as competências do INEP e só lista as habilidades ENEM planejadas', () => {
    const third = buildEssayRubric({ segment: 'ensino-medio', gradeYear: 1, bimester: 3, units: unitsFor('ensino-medio', 1) })
    const fourth = buildEssayRubric({ segment: 'ensino-medio', gradeYear: 1, bimester: 4, units: unitsFor('ensino-medio', 1) })
    if (third.kind !== 'enem' || fourth.kind !== 'enem') throw new Error('esperava enem')
    expect(fourth.competencies.map((competency) => competency.id)).toEqual(['C1', 'C2', 'C3', 'C4', 'C5'])
    expect(third.plannedEnemSkills).toEqual([])
    expect(fourth.plannedEnemSkills).toEqual(['C6:H18', 'C6:H19', 'C7:H22', 'C7:H23', 'C7:H24'])
  })

  it('recusa série fora do escopo', () => {
    expect(() => buildEssayRubric({ segment: 'anos-finais', gradeYear: 5, bimester: 1, units: [] })).toThrow('6º ao 9º')
    expect(() => buildEssayRubric({ segment: 'anos-finais', gradeYear: 7, bimester: 5, units: [] })).toThrow('Bimestre')
  })
})

describe('essayReportCardGrade', () => {
  it('Fundamental divide pelo máximo dos critérios pontuados', () => {
    const rubric = buildEssayRubric({ segment: 'anos-finais', gradeYear: 6, bimester: 4, units: unitsFor('anos-finais', 6) })
    expect(essayReportCardGrade(rubric, { proposta_genero: 3, norma_padrao: 3, desenvolvimento: 3 })).toBe(7.5)
    expect(essayReportCardGrade(rubric, { proposta_genero: 4, norma_padrao: 2, desenvolvimento: 3 })).toBe(7.5)
    expect(() => essayReportCardGrade(rubric, { proposta_genero: 3 })).toThrow('Nível inválido')
  })

  it('ENEM converte 0-1000 em 0-10 e só aceita os níveis oficiais', () => {
    const rubric = buildEssayRubric({ segment: 'ensino-medio', gradeYear: 3, bimester: 2, units: [] })
    expect(essayReportCardGrade(rubric, { C1: 120, C2: 160, C3: 160, C4: 160, C5: 200 })).toBe(8)
    expect(() => essayReportCardGrade(rubric, { C1: 130, C2: 160, C3: 160, C4: 160, C5: 200 })).toThrow('C1')
  })
})

describe('parseEnemSkillLines', () => {
  it('aceita linhas com origem e separador ;', () => {
    expect(parseEnemSkillLines('C6:H18 (unidade)\nc7:h22 ; lixo')).toEqual(['C6:H18', 'C7:H22'])
  })
})
