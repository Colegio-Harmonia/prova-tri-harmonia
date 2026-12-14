import { z } from 'zod'

/**
 * Proposta de redação como a professora edita: pode vir da IA, ser escrita
 * do zero ou misturar textos gerados com textos anexados por ela.
 */
export const MOTIVATING_TEXT_KINDS = ['texto', 'dados', 'imagem_descrita'] as const
/** ia: gerado agora; professor: escrito pela professora; anexado: trecho de fonte externa (notícia, livro). */
export const MOTIVATING_TEXT_ORIGINS = ['ia', 'professor', 'anexado'] as const
export const MAX_MOTIVATING_TEXTS = 4

export const motivatingTextSchema = z.object({
  label: z.string().max(40),
  kind: z.enum(MOTIVATING_TEXT_KINDS),
  origin: z.enum(MOTIVATING_TEXT_ORIGINS),
  title: z.string().max(200),
  content: z.string().max(6000),
  sourceNote: z.string().max(400),
})

export const essayPromptDraftSchema = z.object({
  genre: z.string().min(1).max(80),
  theme: z.string().max(400),
  command: z.string().max(3000),
  motivatingTexts: z.array(motivatingTextSchema).max(MAX_MOTIVATING_TEXTS),
  studentChecklist: z.array(z.string().max(300)).max(8),
  lines: z.number().int().min(10).max(40),
  minimumLines: z.number().int().min(1).max(40),
})

export type MotivatingText = z.infer<typeof motivatingTextSchema>
export type EssayPromptDraft = z.infer<typeof essayPromptDraftSchema>

export type ReviewSeverity = 'bloqueia' | 'atencao' | 'sugestao'
export type ReviewFinding = {
  /** "tema", "comando", "lembretes" ou o rótulo do texto ("Texto II"). */
  target: string
  severity: ReviewSeverity
  issue: string
  suggestion: string
  /** Texto pronto para substituir o campo inteiro, quando a correção é direta. */
  replacement?: string
  source: 'regra' | 'ia'
}

/**
 * Página 1 (proposta) precisa caber em um A4 sozinha. Estimativa conservadora
 * em caracteres para corpo 11pt com margens da folha PTR1-R.
 */
export const PAGE_ONE_CHAR_BUDGET = 4200

export function draftCharCount(draft: EssayPromptDraft) {
  return draft.theme.length + draft.command.length
    + draft.motivatingTexts.reduce((sum, text) => sum + text.title.length + text.content.length + text.sourceNote.length + 40, 0)
    + draft.studentChecklist.reduce((sum, item) => sum + item.length + 4, 0)
}

/** Checagens que não precisam de IA: rodam sempre, antes do agente. */
export function ruleBasedReview(draft: EssayPromptDraft): ReviewFinding[] {
  const findings: ReviewFinding[] = []
  const add = (finding: Omit<ReviewFinding, 'source'>) => findings.push({ ...finding, source: 'regra' })

  if (draft.theme.trim().length < 10) add({ target: 'tema', severity: 'bloqueia', issue: 'O tema está vazio ou curto demais.', suggestion: 'Escreva o tema em uma frase completa.' })
  if (draft.command.trim().length < 40) add({ target: 'comando', severity: 'bloqueia', issue: 'O comando está vazio ou curto demais.', suggestion: 'Diga ao aluno o gênero, o objetivo, para quem ele escreve e onde o texto circularia.' })
  if (!draft.motivatingTexts.length) add({ target: 'textos', severity: 'atencao', issue: 'A proposta não tem textos de apoio.', suggestion: 'Inclua de 2 a 3 textos de apoio para o aluno não escrever sem repertório.' })

  draft.motivatingTexts.forEach((text, index) => {
    const target = text.label.trim() || `Texto ${index + 1}`
    if (text.content.trim().length < 40) add({ target, severity: 'bloqueia', issue: 'O texto de apoio está vazio ou curto demais.', suggestion: 'Complete o texto ou remova este item.' })
    if (text.origin === 'anexado' && text.sourceNote.trim().length < 5) add({ target, severity: 'bloqueia', issue: 'Texto anexado de fonte externa sem a fonte.', suggestion: 'Informe veículo ou autor, título e data. Ex.: "Folha de S.Paulo, 12/11/2026".' })
    if (text.origin === 'anexado' && text.content.length > 1800) add({ target, severity: 'atencao', issue: 'O trecho anexado é longo para a página da proposta.', suggestion: 'Use só o trecho necessário da notícia, com a fonte; trechos curtos também respeitam melhor o direito autoral.' })
    if (text.kind === 'dados' && text.origin === 'ia' && !/fict[íi]c/i.test(text.sourceNote)) add({ target, severity: 'bloqueia', issue: 'Dados gerados pela IA sem a nota de fictícios.', suggestion: 'Marque como "Dados fictícios para fins didáticos" ou substitua por dados de fonte real.' })
  })

  const labels = draft.motivatingTexts.map((text) => text.label.trim()).filter(Boolean)
  if (new Set(labels).size !== labels.length) add({ target: 'textos', severity: 'atencao', issue: 'Há textos de apoio com o mesmo rótulo.', suggestion: 'Numere os textos como Texto I, Texto II, Texto III.' })

  const chars = draftCharCount(draft)
  if (chars > PAGE_ONE_CHAR_BUDGET) add({ target: 'textos', severity: 'atencao', issue: `A proposta tem cerca de ${chars} caracteres e pode não caber em uma página A4.`, suggestion: `Reduza para perto de ${PAGE_ONE_CHAR_BUDGET} caracteres, encurtando o texto de apoio mais longo.` })
  return findings
}

export function emptyDraft(genre: string, lines: number, minimumLines: number): EssayPromptDraft {
  return {
    genre,
    theme: '',
    command: '',
    motivatingTexts: [
      { label: 'Texto I', kind: 'texto', origin: 'professor', title: '', content: '', sourceNote: '' },
    ],
    studentChecklist: [],
    lines,
    minimumLines,
  }
}

const ROMAN = ['I', 'II', 'III', 'IV']
export function nextTextLabel(index: number) {
  return `Texto ${ROMAN[index] ?? index + 1}`
}
