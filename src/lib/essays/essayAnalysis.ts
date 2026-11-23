import { z } from 'zod'
import { generateValidatedStructuredContent, type StructuredValidation } from '@/lib/gemini/structuredRepair'
import type { EssayPromptDraft } from './essayPromptDraft'
import { ENEM_ESSAY_LEVELS, type EssayRubric } from './essayRubric'
import { lineText, type EssayTranscription } from './essayTranscription'

/** Camadas de marcação, com forma própria para continuar legíveis em preto e branco. */
export const MARK_CATEGORIES = ['ortografia', 'pontuacao', 'conectivo', 'conectivo_inadequado', 'argumento', 'repertorio', 'intervencao'] as const
export type MarkCategory = (typeof MARK_CATEGORIES)[number]

export type EssayMark = {
  id: string
  category: MarkCategory
  criterion: string
  line: number
  /** Índices das palavras na linha (0 = primeira), inclusivos. */
  wordStart: number
  wordEnd: number
  comment: string
  suggestion?: string
  source: 'ia' | 'professor'
}

export type CriterionScore = { criterion: string; level: number; justification: string }
export type EssayAnalysis = { marks: EssayMark[]; scores: CriterionScore[]; summary: string; nextSteps: string[]; flags: string[] }

/** Critérios que recebem nível nesta régua, com a escala de cada um. */
export function scoredCriteria(rubric: EssayRubric): Array<{ id: string; label: string; levels: number[] }> {
  if (rubric.kind === 'enem') return rubric.competencies.map((competency) => ({ id: competency.id, label: competency.label, levels: [...ENEM_ESSAY_LEVELS] }))
  return rubric.criteria.filter((criterion) => criterion.scored).map((criterion) => ({ id: criterion.criterion, label: criterion.label, levels: [0, 1, 2, 3, 4] }))
}

/** Todos os critérios em que uma marca pode cair (inclusive os só formativos). */
export function markCriteria(rubric: EssayRubric): string[] {
  return rubric.kind === 'enem' ? rubric.competencies.map((competency) => competency.id) : rubric.criteria.map((criterion) => criterion.criterion)
}

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'Parecer geral em 2 ou 3 frases para o professor.' },
    nextSteps: { type: 'array', items: { type: 'string' }, description: 'Exatamente 2 metas curtas para o aluno, citando linhas.' },
    flags: { type: 'array', items: { type: 'string' }, description: 'Alertas que o professor deve confirmar (fuga ao tema, cópia dos textos de apoio, texto curto, gênero errado). Vazio se nada.' },
    marks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          category: { type: 'string', enum: [...MARK_CATEGORIES] },
          criterion: { type: 'string' },
          line: { type: 'integer' },
          wordStart: { type: 'integer' },
          wordEnd: { type: 'integer' },
          comment: { type: 'string', description: 'Explicação curta para o aluno.' },
          suggestion: { type: 'string', description: 'Reescrita sugerida do trecho, quando cabe.' },
        },
        required: ['category', 'criterion', 'line', 'wordStart', 'wordEnd', 'comment'],
      },
    },
    scores: {
      type: 'array',
      items: {
        type: 'object',
        properties: { criterion: { type: 'string' }, level: { type: 'integer' }, justification: { type: 'string', description: 'Por que este nível, citando as linhas.' } },
        required: ['criterion', 'level', 'justification'],
      },
    },
  },
  required: ['summary', 'nextSteps', 'flags', 'marks', 'scores'],
}

const responseZod = z.object({
  summary: z.string().min(10),
  nextSteps: z.array(z.string().min(5)).min(1).max(3),
  flags: z.array(z.string()).max(6),
  marks: z.array(z.object({
    category: z.enum(MARK_CATEGORIES),
    criterion: z.string(),
    line: z.number().int(),
    wordStart: z.number().int(),
    wordEnd: z.number().int(),
    comment: z.string().min(3),
    suggestion: z.string().optional(),
  })).max(80),
  scores: z.array(z.object({ criterion: z.string(), level: z.number().int(), justification: z.string().min(10) })),
})

export type EssayAnalysisRequest = { rubric: EssayRubric; draft: EssayPromptDraft; gradeLabel: string; transcription: EssayTranscription }

export function buildAnalysisInstruction({ rubric, draft, gradeLabel, transcription }: EssayAnalysisRequest) {
  const isEnem = rubric.kind === 'enem'
  const criteriaBlock = isEnem
    ? rubric.competencies.map((competency) => `- ${competency.id}: ${competency.label}. Níveis: ${ENEM_ESSAY_LEVELS.join(', ')}.`).join('\n')
    : rubric.criteria.map((criterion) => `- ${criterion.criterion} (${criterion.label}): ${criterion.scored ? `PONTUA de 0 a 4. Habilidades: ${criterion.scoredSkills.map((skill) => `${skill.code} ${skill.text ?? ''}`).join(' | ')}` : 'SÓ FORMATIVO: pode receber marcas, nunca nível.'}`).join('\n')
  const lines = transcription.lines.filter((line) => line.words.length).map((line) => `L${line.number}: ${line.words.map((word, index) => `${index}:${word.t}`).join(' ')}`).join('\n')
  const filled = transcription.lines.filter((line) => line.words.length).length

  return `Você é professor de Língua Portuguesa corrigindo uma redação manuscrita já transcrita.

TURMA: ${gradeLabel}. GÊNERO PEDIDO: ${draft.genre}. LINHAS ESCRITAS: ${filled} de ${draft.lines} (mínimo ${draft.minimumLines}).
TEMA: ${draft.theme}
COMANDO: ${draft.command}

RÉGUA (${isEnem ? 'competências da redação do ENEM, INEP' : 'Matriz Harmonia; níveis 0 não atende, 1 insuficiente, 2 em desenvolvimento, 3 adequado ao ano, 4 avançado'}):
${criteriaBlock}

REDAÇÃO TRANSCRITA (cada palavra com seu índice na linha; [?] = ilegível):
${lines || '(em branco)'}

TAREFA:
1. Marque trechos com category: ortografia (grafia, acento), pontuacao (pontuação, concordância, regência), conectivo (bem usado), conectivo_inadequado (relação errada ou repetição), argumento (tese, argumentos${isEnem ? '' : ' ou elementos da narrativa'}), repertorio (referência a conhecimento, lei, autor, dado)${isEnem ? ', intervencao (agente, ação, meio, finalidade, detalhamento; um trecho por elemento, nomeando o elemento no comentário)' : ''}.
2. Cada marca usa line e o intervalo wordStart..wordEnd de índices daquela linha. Um trecho que atravessa linhas vira uma marca por linha.
3. criterion de cada marca: ${markCriteria(rubric).join(', ')}.
4. Dê um nível para cada critério que pontua: ${scoredCriteria(rubric).map((criterion) => criterion.id).join(', ')}. Justifique citando linhas (ex.: "L4").
5. Seja justo com o que o ano já estudou. Não invente erro onde a transcrição tem [?].
6. Em flags, só o que o professor precisa confirmar: fuga ao tema, cópia dos textos de apoio, menos de ${draft.minimumLines} linhas, gênero diferente do pedido.
7. Repertório citado (lei, autor, dado): não afirme que está correto; o professor confere.`
}

export function validateAnalysis(parsed: z.infer<typeof responseZod>, request: EssayAnalysisRequest): StructuredValidation<EssayAnalysis> {
  const issues: string[] = []
  const criteria = new Set(markCriteria(request.rubric))
  const scoring = scoredCriteria(request.rubric)
  const wordsPerLine = new Map(request.transcription.lines.map((line) => [line.number, line.words.length]))

  const marks: EssayMark[] = []
  parsed.marks.forEach((mark, index) => {
    const count = wordsPerLine.get(mark.line) ?? 0
    if (!criteria.has(mark.criterion)) { issues.push(`marks[${index}].criterion "${mark.criterion}" não existe; use ${[...criteria].join(', ')}.`); return }
    if (!count || mark.wordStart < 0 || mark.wordEnd < mark.wordStart || mark.wordEnd >= count) { issues.push(`marks[${index}] aponta palavras inexistentes na linha ${mark.line} (ela tem ${count} palavras, índices 0 a ${count - 1}).`); return }
    marks.push({ ...mark, id: `ia-${index}`, source: 'ia' })
  })

  const scores: CriterionScore[] = []
  for (const criterion of scoring) {
    const score = parsed.scores.find((item) => item.criterion === criterion.id)
    if (!score) issues.push(`Falta o nível do critério ${criterion.id}.`)
    else if (!criterion.levels.includes(score.level)) issues.push(`Nível ${score.level} inválido para ${criterion.id}; use ${criterion.levels.join(', ')}.`)
    else scores.push(score)
  }
  return { value: { marks, scores, summary: parsed.summary, nextSteps: parsed.nextSteps.slice(0, 2), flags: parsed.flags }, issues }
}

/** Sugestão da IA: marcas e níveis. O professor sempre revisa e aprova. */
export async function analyzeEssay(request: EssayAnalysisRequest): Promise<EssayAnalysis> {
  const result = await generateValidatedStructuredContent({
    context: 'essays/analysis',
    prompt: buildAnalysisInstruction(request),
    responseSchema: RESPONSE_SCHEMA,
    zodSchema: responseZod,
    validate: (parsed) => validateAnalysis(parsed, request),
  })
  return result.value
}

/** Linha e texto do trecho marcado, para mostrar no painel. */
export function markQuote(mark: Pick<EssayMark, 'line' | 'wordStart' | 'wordEnd'>, transcription: EssayTranscription) {
  const line = transcription.lines.find((item) => item.number === mark.line)
  return line ? line.words.slice(mark.wordStart, mark.wordEnd + 1).map((word) => word.t).join(' ') : ''
}

export { lineText }
