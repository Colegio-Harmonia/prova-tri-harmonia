import type { ExamQuestion } from '@/lib/gemini/examSchema'

const LETTERS = ['A', 'B', 'C', 'D', 'E']

type Reduction = { question: ExamQuestion; notes: string } | { error: string }

export function reduceAeeAlternatives(question: ExamQuestion, preferred?: string): Reduction {
  const alternatives = question.alternatives
  const correct = question.correctLetter
  if (question.type !== 'objetiva' || alternatives?.map(option => option.letter).join('') !== 'ABCDE') {
    return { error: 'A redução para A–D exige uma questão com alternativas de A a E.' }
  }
  if (!correct || !LETTERS.includes(correct)) return { error: 'Defina a resposta correta antes de reduzir as alternativas.' }
  if (preferred && preferred === correct && correct !== 'E') return { error: 'A alternativa indicada corresponde ao gabarito. Escolha uma opção incorreta.' }

  // As imagens compostas do acervo podem trazer a letra gravada na figura.
  const source = question.acervoRef?.original
  const sourceOptions = Array.isArray(source?.alternativas)
    ? [...source.alternativas].sort((a, b) => a.posicao - b.posicao) : []
  const media = question.image?.originalBankMedia && Array.isArray(source?.midias) ? source.midias : []
  const keepsImageLabels = (letter: string) => {
    const affectedPositions = sourceOptions.slice(LETTERS.indexOf(letter)).map(option => option.posicao)
    return !media.some(item => item?.local === 'alternativa' && affectedPositions.includes(item.alternativa_posicao))
  }

  const candidates = preferred && preferred !== correct ? [preferred] : [...LETTERS].reverse()
  const removed = candidates.find(letter => letter !== correct && LETTERS.includes(letter) && keepsImageLabels(letter))
  if (!removed) return { error: 'A redução mudaria letras impressas na imagem original de uma alternativa.' }
  const retained = alternatives.filter(option => option.letter !== removed)
  const correctLetter = LETTERS[retained.findIndex(option => option.letter === correct)]!
  const inline = question.acervoInlineContent
  return {
    question: {
      ...question,
      alternatives: retained.map((option, index) => ({ ...option, letter: LETTERS[index]! })),
      correctLetter,
      originalAlternativeLetters: retained.map(option => option.letter),
      acervoInlineContent: inline && {
        ...inline,
        alternatives: Object.fromEntries(retained.flatMap((option, index) => {
          const parts = inline.alternatives?.[option.letter]
          return parts ? [[LETTERS[index]!, parts] as const] : []
        })),
      },
    },
    notes: correctLetter === correct
      ? `Removi a alternativa incorreta ${removed}. A resposta correta continua na letra ${correct}.`
      : `Removi a alternativa incorreta ${removed}. A resposta correta passou da letra ${correct} para ${correctLetter}, com o mesmo texto.`,
  }
}
