import { z } from 'zod'
import { generateValidatedStructuredContent, type StructuredValidation } from '@/lib/gemini/structuredRepair'
import { ruleBasedReview, type EssayPromptDraft, type ReviewFinding } from './essayPromptDraft'
import type { EssayRubric, EssaySegment } from './essayRubric'

export type EssayPromptReview = {
  verdict: 'adequada' | 'ajustes_recomendados' | 'precisa_corrigir'
  summary: string
  findings: ReviewFinding[]
}

const SEVERITIES = ['bloqueia', 'atencao', 'sugestao'] as const

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'Parecer em 1 ou 2 frases para a professora.' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          target: { type: 'string', description: '"tema", "comando", "lembretes" ou o rótulo exato do texto de apoio (ex.: "Texto II").' },
          severity: { type: 'string', enum: [...SEVERITIES] },
          issue: { type: 'string', description: 'O problema, em uma frase.' },
          suggestion: { type: 'string', description: 'O que fazer, em uma frase.' },
          replacement: { type: 'string', description: 'Opcional: texto completo corrigido para substituir o campo inteiro. Vazio quando a correção depende da professora.' },
        },
        required: ['target', 'severity', 'issue', 'suggestion'],
      },
    },
  },
  required: ['summary', 'findings'],
}

const responseZod = z.object({
  summary: z.string().min(5),
  findings: z.array(z.object({
    target: z.string().min(1),
    severity: z.enum(SEVERITIES),
    issue: z.string().min(5),
    suggestion: z.string().min(5),
    replacement: z.string().optional(),
  })).max(12),
})

export type EssayPromptReviewRequest = {
  segment: EssaySegment
  gradeYear: number
  bimester: number
  draft: EssayPromptDraft
  rubric: EssayRubric
}

const ORIGIN_LABEL = { ia: 'gerado pela IA', professor: 'escrito pela professora', anexado: 'anexado de fonte externa' } as const

export function reviewTargets(draft: EssayPromptDraft) {
  return ['tema', 'comando', 'lembretes', 'textos', ...draft.motivatingTexts.map((text) => text.label.trim())]
}

export function buildReviewInstruction({ segment, gradeYear, bimester, draft, rubric }: EssayPromptReviewRequest, today: Date = new Date()) {
  const todayLabel = today.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
  const turma = segment === 'ensino-medio' ? `${gradeYear}ª série do Ensino Médio` : `${gradeYear}º ano do Ensino Fundamental`
  const criteria = rubric.kind === 'enem'
    ? rubric.competencies.map((competency) => `- ${competency.id}: ${competency.label}`).join('\n')
    : rubric.criteria.map((criterion) => `- ${criterion.label}: ${criterion.scored ? `pontua (${criterion.scoredSkills.map((skill) => skill.code).join(', ')})` : 'só formativo'}`).join('\n')
  const texts = draft.motivatingTexts.map((text) => `### ${text.label} (${text.kind}, ${ORIGIN_LABEL[text.origin]})\nTítulo: ${text.title}\nFonte: ${text.sourceNote || '(sem fonte)'}\n"""\n${text.content}\n"""`).join('\n\n')

  return `Você é coordenador pedagógico de Língua Portuguesa e revisa uma PROPOSTA DE REDAÇÃO editada por uma professora, antes de ela ser impressa.

HOJE: ${todayLabel}. Datas até hoje não são futuras.
TURMA: ${turma}, ${bimester}º bimestre. GÊNERO: ${draft.genre}. FOLHA: ${draft.lines} linhas.
RÉGUA DE CORREÇÃO:
${criteria}

TEMA:
"""
${draft.theme}
"""

COMANDO:
"""
${draft.command}
"""

LEMBRETES AO ALUNO:
${draft.studentChecklist.map((item) => `- ${item}`).join('\n') || '(nenhum)'}

TEXTOS DE APOIO:
${texts || '(nenhum)'}

VERIFIQUE, e aponte só o que precisa de ação:
1. Os textos de apoio tratam do tema e dão repertório sem entregar a tese pronta.
2. O comando pede o gênero indicado, com objetivo, interlocutor e circulação claros${rubric.kind === 'enem' ? ', e pede proposta de intervenção que respeite os direitos humanos' : ''}.
3. Linguagem, extensão e assunto adequados à idade da turma; conteúdo sensível tratado com cuidado.
4. Comando, lembretes e textos são coerentes entre si e com a régua de correção.
5. Texto anexado de fonte externa: tem fonte identificável e é um trecho, não a obra inteira. Você não consegue confirmar se uma notícia é verdadeira; se houver afirmação factual forte, peça à professora que confira na fonte.
6. Erros de português nos textos da proposta.

REGRAS DA RESPOSTA:
- "target" precisa ser exatamente um destes: ${reviewTargets(draft).map((target) => `"${target}"`).join(', ')}.
- "bloqueia" só para o que impede a aplicação (fora do tema, inadequado à idade, comando errado). "atencao" para o que deve mudar. "sugestao" para melhorias.
- Em texto anexado de fonte externa, nunca reescreva o conteúdo em "replacement": a professora decide o recorte.
- Se a proposta estiver adequada, devolva findings vazio e diga isso no summary.`
}

export function validateReview(parsed: z.infer<typeof responseZod>, draft: EssayPromptDraft): StructuredValidation<z.infer<typeof responseZod>> {
  const targets = new Set(reviewTargets(draft))
  const unknown = parsed.findings.filter((finding) => !targets.has(finding.target.trim()))
  const attachedLabels = new Set(draft.motivatingTexts.filter((text) => text.origin === 'anexado').map((text) => text.label.trim()))
  const issues = unknown.length ? [`target inválido: ${unknown.map((finding) => finding.target).join(', ')}. Use só: ${[...targets].join(', ')}.`] : []
  const value = {
    ...parsed,
    // Trecho de fonte externa nunca é reescrito pela IA.
    findings: parsed.findings.map((finding) => attachedLabels.has(finding.target.trim()) || !finding.replacement?.trim() ? { ...finding, replacement: undefined } : finding),
  }
  return { value, issues }
}

export function verdictFor(findings: ReviewFinding[]): EssayPromptReview['verdict'] {
  if (findings.some((finding) => finding.severity === 'bloqueia')) return 'precisa_corrigir'
  if (findings.some((finding) => finding.severity === 'atencao')) return 'ajustes_recomendados'
  return 'adequada'
}

/**
 * Revisão em duas camadas: regras fixas sempre; a IA só lê a proposta quando
 * ela já está completa o suficiente para valer a chamada.
 */
export async function reviewEssayPrompt(request: EssayPromptReviewRequest): Promise<EssayPromptReview> {
  const rules = ruleBasedReview(request.draft)
  if (rules.some((finding) => finding.severity === 'bloqueia')) {
    return { verdict: 'precisa_corrigir', summary: 'Complete os campos apontados antes da revisão pela IA.', findings: rules }
  }
  const result = await generateValidatedStructuredContent({
    context: 'essays/prompt-review',
    prompt: buildReviewInstruction(request),
    responseSchema: RESPONSE_SCHEMA,
    zodSchema: responseZod,
    validate: (parsed) => validateReview(parsed, request.draft),
  })
  const findings: ReviewFinding[] = [...rules, ...result.value.findings.map((finding) => ({ ...finding, target: finding.target.trim(), source: 'ia' as const }))]
  return { verdict: verdictFor(findings), summary: result.value.summary, findings }
}
