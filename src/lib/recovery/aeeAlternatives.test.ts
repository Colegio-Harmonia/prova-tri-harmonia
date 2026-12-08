import { describe, expect, it } from 'vitest'
import type { ExamQuestion } from '@/lib/gemini/examSchema'
import { reduceAeeAlternatives } from './aeeAlternatives'

const fixture = (correctLetter: string | null) => ({
  number: 7,
  type: 'objetiva',
  statement: 'Questão de teste',
  alternatives: ['A', 'B', 'C', 'D', 'E'].map(letter => ({ letter, text: 'Texto ' + letter })),
  correctLetter,
  bnccCodes: ['EF06CI03'],
  bloomLevel: 'aplicar',
}) as ExamQuestion

describe('redução de alternativas em readaptação AEE', () => {
  it('preserva a resposta E e a apresenta como D', () => {
    const original = fixture('E')
    const reduced = reduceAeeAlternatives(original)
    expect(reduced).toMatchObject({ question: {
      correctLetter: 'D', originalAlternativeLetters: ['A', 'B', 'C', 'E'], statement: original.statement,
      bnccCodes: original.bnccCodes, bloomLevel: original.bloomLevel,
    } })
    if (!('question' in reduced)) throw new Error(reduced.error)
    expect(reduced.question.alternatives?.at(-1)).toEqual({ letter: 'D', text: 'Texto E' })
    expect(original.correctLetter).toBe('E')
    expect(original.alternatives).toHaveLength(5)
  })

  it('remove C quando indicada e mantém E como resposta D', () => {
    const result = reduceAeeAlternatives(fixture('E'), 'C')
    expect(result).toMatchObject({ question: { correctLetter: 'D', originalAlternativeLetters: ['A', 'B', 'D', 'E'] } })
  })

  it('mantém a letra do gabarito quando pode remover E', () => {
    expect(reduceAeeAlternatives(fixture('B'))).toMatchObject({ question: { correctLetter: 'B', originalAlternativeLetters: ['A', 'B', 'C', 'D'] } })
  })

  it('rejeita gabarito ausente ou uma solicitação direta de remover a correta A', () => {
    expect(reduceAeeAlternatives(fixture(null))).toHaveProperty('error')
    expect(reduceAeeAlternatives(fixture('A'), 'A')).toHaveProperty('error')
  })
})
