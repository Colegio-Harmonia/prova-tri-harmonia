import { describe, expect, it } from 'vitest'
import { PAGE_ONE_CHAR_BUDGET, emptyDraft, nextTextLabel, ruleBasedReview, type EssayPromptDraft } from './essayPromptDraft'
import { buildEssayRubric } from './essayRubric'
import { buildReviewInstruction, reviewEssayPrompt, validateReview, verdictFor } from './essayPromptReview'

const longText = 'Muitas escolas discutem o uso do celular em sala. Alguns professores defendem regras claras, outros preferem a proibição total.'

function draft(patch: Partial<EssayPromptDraft> = {}): EssayPromptDraft {
  return {
    genre: 'Artigo de opinião',
    theme: 'O uso do celular durante as aulas',
    command: 'Escreva um artigo de opinião para o jornal da escola defendendo seu ponto de vista sobre o celular em sala.',
    motivatingTexts: [
      { label: 'Texto I', kind: 'texto', origin: 'professor', title: 'Debate', content: longText, sourceNote: 'Texto elaborado pela professora' },
      { label: 'Texto II', kind: 'texto', origin: 'anexado', title: 'Notícia', content: longText, sourceNote: 'Jornal da Cidade, 10/11/2026' },
    ],
    studentChecklist: ['Deixe clara sua opinião.'],
    lines: 25,
    minimumLines: 10,
    ...patch,
  }
}

describe('ruleBasedReview', () => {
  it('não aponta nada numa proposta completa', () => {
    expect(ruleBasedReview(draft())).toEqual([])
  })

  it('bloqueia texto anexado sem fonte', () => {
    const texts = draft().motivatingTexts.map((text) => (text.origin === 'anexado' ? { ...text, sourceNote: '' } : text))
    const findings = ruleBasedReview(draft({ motivatingTexts: texts }))
    expect(findings).toEqual([expect.objectContaining({ target: 'Texto II', severity: 'bloqueia', source: 'regra' })])
  })

  it('bloqueia tema e comando vazios e avisa quando passa de uma página', () => {
    const blank = emptyDraft('Crônica', 20, 7)
    expect(ruleBasedReview(blank).map((finding) => finding.target)).toEqual(expect.arrayContaining(['tema', 'comando', 'Texto I']))
    const huge = draft({ motivatingTexts: [{ ...draft().motivatingTexts[0]!, content: 'a'.repeat(PAGE_ONE_CHAR_BUDGET) }] })
    expect(ruleBasedReview(huge).some((finding) => finding.issue.includes('A4'))).toBe(true)
  })

  it('cobra a nota de fictícios só em dados gerados pela IA', () => {
    const ai = { label: 'Texto III', kind: 'dados' as const, origin: 'ia' as const, title: 'Enquete', content: longText, sourceNote: 'Pesquisa' }
    expect(ruleBasedReview(draft({ motivatingTexts: [ai] })).some((finding) => finding.target === 'Texto III')).toBe(true)
    expect(ruleBasedReview(draft({ motivatingTexts: [{ ...ai, origin: 'anexado', sourceNote: 'IBGE, PNAD 2025' }] })).some((finding) => finding.target === 'Texto III')).toBe(false)
  })

  it('numera os textos em romanos', () => {
    expect([0, 1, 2, 3].map(nextTextLabel)).toEqual(['Texto I', 'Texto II', 'Texto III', 'Texto IV'])
  })
})

describe('agente de revisão', () => {
  const rubric = buildEssayRubric({ segment: 'anos-finais', gradeYear: 9, bimester: 4, units: [] })

  it('instrução traz os textos com origem e os alvos válidos', () => {
    const instruction = buildReviewInstruction({ segment: 'anos-finais', gradeYear: 9, bimester: 4, draft: draft(), rubric }, new Date('2026-11-23T15:00:00Z'))
    expect(instruction).toContain('HOJE: 23/11/2026')
    expect(instruction).toContain('### Texto II (texto, anexado de fonte externa)')
    expect(instruction).toContain('"Texto I", "Texto II"')
    expect(instruction).toContain('não consegue confirmar se uma notícia é verdadeira')
  })

  it('recusa alvo inexistente e nunca reescreve texto anexado', () => {
    const response = {
      summary: 'Ajustes pequenos.',
      findings: [
        { target: 'Texto II', severity: 'atencao' as const, issue: 'Trecho longo demais.', suggestion: 'Reduza o trecho.', replacement: 'versão reescrita' },
        { target: 'tema', severity: 'sugestao' as const, issue: 'Tema genérico.', suggestion: 'Delimite o recorte.', replacement: 'O celular em sala de aula: regra ou proibição?' },
      ],
    }
    const ok = validateReview(response, draft())
    expect(ok.issues).toEqual([])
    expect(ok.value.findings[0]!.replacement).toBeUndefined()
    expect(ok.value.findings[1]!.replacement).toContain('regra ou proibição')
    expect(validateReview({ ...response, findings: [{ ...response.findings[1]!, target: 'Texto IX' }] }, draft()).issues[0]).toContain('Texto IX')
  })

  it('não chama a IA quando as regras já bloqueiam', async () => {
    const review = await reviewEssayPrompt({ segment: 'anos-finais', gradeYear: 9, bimester: 4, draft: emptyDraft('Crônica', 20, 7), rubric })
    expect(review.verdict).toBe('precisa_corrigir')
    expect(review.findings.every((finding) => finding.source === 'regra')).toBe(true)
  })

  it('veredito segue a gravidade mais alta', () => {
    expect(verdictFor([])).toBe('adequada')
    expect(verdictFor([{ target: 'tema', severity: 'sugestao', issue: 'x', suggestion: 'y', source: 'ia' }])).toBe('adequada')
    expect(verdictFor([{ target: 'tema', severity: 'atencao', issue: 'x', suggestion: 'y', source: 'ia' }])).toBe('ajustes_recomendados')
  })
})
