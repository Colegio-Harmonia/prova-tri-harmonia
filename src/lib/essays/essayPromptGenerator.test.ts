import { describe, expect, it } from 'vitest'
import planning2026 from './__fixtures__/lpPlanning2026.json'
import { buildEssayRubric, type EssaySegment, type PlannedEssayUnit } from './essayRubric'
import { allowedFocusCodes, buildEssayPromptInstruction, essaySheetLines, validateGeneratedEssayPrompt, type EssayPromptRequest } from './essayPromptGenerator'

type FixtureUnit = PlannedEssayUnit & { segment: EssaySegment; gradeYear: number }
const units = planning2026.units as FixtureUnit[]

function request(segment: EssaySegment, gradeYear: number, genre: string): EssayPromptRequest {
  const scoped = units.filter((unit) => unit.segment === segment && unit.gradeYear === gradeYear)
  return { segment, gradeYear, bimester: 4, genre, unitTitles: scoped.map((unit) => unit.unitTitle), rubric: buildEssayRubric({ segment, gradeYear, bimester: 4, units: scoped }) }
}

const validResponse = {
  theme: 'O uso do celular durante as aulas',
  command: 'Escreva um artigo de opinião para o jornal da escola defendendo seu ponto de vista sobre o uso do celular em sala.',
  motivatingTexts: [
    { label: 'Texto I', kind: 'texto' as const, title: 'Conversa no intervalo', content: 'Um diálogo entre dois alunos sobre o celular na sala, com argumentos dos dois lados e sem conclusão definida.', sourceNote: 'Texto elaborado para esta proposta' },
    { label: 'Texto II', kind: 'dados' as const, title: 'Enquete da turma', content: 'Em uma enquete fictícia com 120 alunos, 70 disseram que o celular atrapalha a concentração e 50 disseram que ajuda nas pesquisas.', sourceNote: 'Dados fictícios para fins didáticos' },
  ],
  studentChecklist: ['Deixe claro seu ponto de vista.', 'Use conectivos variados.', 'Revise a ortografia.'],
  focusSkills: [{ code: 'ef69lp07', howItShows: 'Adequação do artigo ao jornal da escola.' }],
  teacherNote: 'Observe se o aluno sustenta a posição com argumentos próprios.',
}

describe('essaySheetLines', () => {
  it('segue a progressão por série', () => {
    expect(essaySheetLines('anos-finais', 6)).toEqual({ lines: 20, minimum: 7 })
    expect(essaySheetLines('anos-finais', 9)).toEqual({ lines: 25, minimum: 10 })
    expect(essaySheetLines('ensino-medio', 3)).toEqual({ lines: 30, minimum: 8 })
  })
})

describe('buildEssayPromptInstruction', () => {
  it('leva ao modelo só as habilidades que pontuam e as regras de autoria', () => {
    const req = request('anos-finais', 9, 'Artigo de opinião')
    const instruction = buildEssayPromptInstruction(req)
    expect(instruction).toContain('9º ano do Ensino Fundamental')
    expect(instruction).toContain('EF89LP29')
    expect(instruction).toContain(allowedFocusCodes(req.rubric).join(', '))
    expect(instruction).toContain('Nunca copie')
    expect(instruction).toContain('Dados fictícios para fins didáticos')
  })

  it('no Ensino Médio usa as competências do INEP e não lista código BNCC', () => {
    const req = request('ensino-medio', 1, 'Dissertativo-argumentativo')
    const instruction = buildEssayPromptInstruction(req)
    expect(instruction).toContain('competências da redação do ENEM')
    expect(instruction).toContain('proposta de intervenção')
    expect(allowedFocusCodes(req.rubric)).toEqual([])
  })
})

describe('validateGeneratedEssayPrompt', () => {
  it('aceita resposta válida e normaliza o código', () => {
    const result = validateGeneratedEssayPrompt(validResponse, request('anos-finais', 9, 'Artigo de opinião'))
    expect(result.issues).toEqual([])
    expect(result.value.focusSkills[0]!.code).toBe('EF69LP07')
  })

  it('recusa código BNCC fora do planejamento', () => {
    const result = validateGeneratedEssayPrompt({ ...validResponse, focusSkills: [{ code: 'EF09LP03', howItShows: 'Tese e contra-argumento.' }] }, request('anos-finais', 9, 'Artigo de opinião'))
    expect(result.issues.join(' ')).toContain('EF09LP03')
  })

  it('recusa dados sem a nota de fictícios', () => {
    const texts = [validResponse.motivatingTexts[0]!, { ...validResponse.motivatingTexts[1]!, sourceNote: 'IBGE, 2025' }]
    const result = validateGeneratedEssayPrompt({ ...validResponse, motivatingTexts: texts }, request('anos-finais', 9, 'Artigo de opinião'))
    expect(result.issues.join(' ')).toContain('Dados fictícios')
  })

  it('exige proposta de intervenção no Ensino Médio', () => {
    const result = validateGeneratedEssayPrompt({ ...validResponse, focusSkills: [] }, request('ensino-medio', 2, 'Dissertativo-argumentativo'))
    expect(result.issues.join(' ')).toContain('intervenção')
  })
})
