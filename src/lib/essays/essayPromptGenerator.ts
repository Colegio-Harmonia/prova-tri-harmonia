import { z } from 'zod'
import { generateValidatedStructuredContent, type StructuredValidation } from '@/lib/gemini/structuredRepair'
import type { EssayPromptDraft } from './essayPromptDraft'
import type { EssayRubric, EssaySegment } from './essayRubric'

/** Gêneros que cabem na folha de redação com linhas, por segmento. */
export const ESSAY_GENRES: Record<EssaySegment, string[]> = {
  'anos-finais': ['Artigo de opinião', 'Carta aberta', 'Carta de reclamação', 'Conto', 'Crônica', 'Notícia', 'Reportagem', 'Resenha', 'Resumo', 'Biografia', 'Dissertativo-argumentativo'],
  'ensino-medio': ['Dissertativo-argumentativo'],
}

/** Linhas da folha e mínimo para correção, por série. */
export function essaySheetLines(segment: EssaySegment, gradeYear: number) {
  if (segment === 'ensino-medio') return { lines: 30, minimum: 8 }
  return gradeYear <= 7 ? { lines: 20, minimum: 7 } : { lines: 25, minimum: 10 }
}

const MOTIVATING_KINDS = ['texto', 'dados', 'imagem_descrita'] as const

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    theme: { type: 'string', description: 'Tema da redação, em uma frase, como aparece no topo da folha.' },
    command: { type: 'string', description: 'Comando da proposta dirigido ao aluno: gênero, objetivo, interlocutor e condições de produção.' },
    motivatingTexts: {
      type: 'array',
      description: 'De 2 a 4 textos de apoio, escritos agora para esta proposta.',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string', description: 'Ex.: "Texto I".' },
          kind: { type: 'string', enum: [...MOTIVATING_KINDS] },
          title: { type: 'string' },
          content: { type: 'string', description: 'Conteúdo do texto de apoio. Para imagem_descrita, a descrição em palavras da cena.' },
          sourceNote: { type: 'string', description: 'Origem: sempre "Texto elaborado para esta proposta" ou "Dados fictícios para fins didáticos".' },
        },
        required: ['label', 'kind', 'title', 'content', 'sourceNote'],
      },
    },
    studentChecklist: { type: 'array', items: { type: 'string' }, description: 'De 3 a 5 lembretes curtos para o aluno, ligados aos critérios que pontuam.' },
    focusSkills: {
      type: 'array',
      description: 'Habilidades da lista recebida que esta proposta mobiliza, com uma frase sobre como aparecem na redação.',
      items: { type: 'object', properties: { code: { type: 'string' }, howItShows: { type: 'string' } }, required: ['code', 'howItShows'] },
    },
    teacherNote: { type: 'string', description: 'Uma ou duas frases ao professor sobre o que observar na correção.' },
  },
  required: ['theme', 'command', 'motivatingTexts', 'studentChecklist', 'focusSkills', 'teacherNote'],
}

const responseZod = z.object({
  theme: z.string().min(10),
  command: z.string().min(40),
  motivatingTexts: z.array(z.object({
    label: z.string().min(1),
    kind: z.enum(MOTIVATING_KINDS),
    title: z.string().min(1),
    content: z.string().min(60),
    sourceNote: z.string().min(1),
  })).min(2).max(4),
  studentChecklist: z.array(z.string().min(5)).min(3).max(5),
  focusSkills: z.array(z.object({ code: z.string(), howItShows: z.string().min(10) })),
  teacherNote: z.string().min(10),
})

export type GeneratedEssayPrompt = EssayPromptDraft & {
  focusSkills: Array<{ code: string; howItShows: string }>
  teacherNote: string
}

export type EssayPromptRequest = {
  segment: EssaySegment
  gradeYear: number
  bimester: number
  genre: string
  /** Ideia de tema do professor; quando vazia, a IA propõe. */
  themeHint?: string
  /** Títulos das unidades planejadas, como contexto de conteúdo. */
  unitTitles: string[]
  rubric: EssayRubric
}

function gradeLabel(segment: EssaySegment, gradeYear: number) {
  return segment === 'ensino-medio' ? `${gradeYear}ª série do Ensino Médio` : `${gradeYear}º ano do Ensino Fundamental`
}

/** Habilidades que a proposta pode citar: só as que pontuam na matriz. */
export function allowedFocusCodes(rubric: EssayRubric): string[] {
  if (rubric.kind === 'enem') return []
  return [...new Set(rubric.criteria.flatMap((criterion) => criterion.scoredSkills.map((skill) => skill.code)))].sort()
}

export function buildEssayPromptInstruction(request: EssayPromptRequest): string {
  const { segment, gradeYear, bimester, genre, themeHint, unitTitles, rubric } = request
  const { lines, minimum } = essaySheetLines(segment, gradeYear)
  const isEnem = rubric.kind === 'enem'

  const criteriaBlock = isEnem
    ? rubric.competencies.map((competency) => `- ${competency.id}: ${competency.label}`).join('\n')
    : rubric.criteria.map((criterion) => {
        const skills = criterion.scoredSkills.map((skill) => `${skill.code}: ${skill.text ?? ''}`).join('\n    ')
        return `- ${criterion.label} (${criterion.scored ? 'pontua' : 'só formativo'})${skills ? `\n    ${skills}` : ''}`
      }).join('\n')

  return `Você é professor de Língua Portuguesa do Colégio Harmonia e vai elaborar uma PROPOSTA DE REDAÇÃO manuscrita.

TURMA: ${gradeLabel(segment, gradeYear)}, ${bimester}º bimestre.
GÊNERO PEDIDO: ${genre}.
FOLHA: ${lines} linhas; textos com menos de ${minimum} linhas são sinalizados ao professor.
${themeHint?.trim() ? `IDEIA DE TEMA DO PROFESSOR: ${themeHint.trim()}` : 'TEMA: proponha um tema atual, adequado à idade e ligado ao cotidiano dos alunos.'}

CONTEÚDOS PLANEJADOS ATÉ ESTE BIMESTRE (contexto, não precisa usar todos):
${unitTitles.length ? unitTitles.map((title) => `- ${title}`).join('\n') : '- (sem planejamento cadastrado)'}

${isEnem ? 'RÉGUA DE CORREÇÃO: competências da redação do ENEM (INEP):' : 'RÉGUA DE CORREÇÃO (Matriz Harmonia, habilidades BNCC planejadas):'}
${criteriaBlock}

REGRAS OBRIGATÓRIAS:
1. O comando diz ao aluno o gênero, o objetivo, para quem escreve e onde o texto circularia.${isEnem ? ' Use o modelo do ENEM: texto dissertativo-argumentativo em norma-padrão, com proposta de intervenção que respeite os direitos humanos.' : ''}
2. Todos os textos de apoio são escritos agora por você. Nunca copie nem resuma texto real de jornal, livro, música ou site, e não atribua frases a pessoas reais.
3. Números só como "Dados fictícios para fins didáticos", com essa nota em sourceNote. Não invente estatística atribuída a instituição real.
4. Imagem ou charge entra como descrição em palavras (kind "imagem_descrita"), nunca como referência a uma obra existente.
5. Os textos de apoio sustentam o tema sem entregar a tese pronta.
6. focusSkills só pode usar códigos desta lista: ${allowedFocusCodes(rubric).join(', ') || '(nenhum: devolva lista vazia)'}.
7. Linguagem adequada à idade da turma. Português do Brasil.`
}

export function validateGeneratedEssayPrompt(parsed: z.infer<typeof responseZod>, request: EssayPromptRequest): StructuredValidation<z.infer<typeof responseZod>> {
  const issues: string[] = []
  const allowed = new Set(allowedFocusCodes(request.rubric))
  const invented = parsed.focusSkills.filter((skill) => !allowed.has(skill.code.trim().toUpperCase()))
  if (invented.length) issues.push(`focusSkills usa códigos fora da lista permitida: ${invented.map((skill) => skill.code).join(', ')}. Use só códigos da lista.`)
  for (const text of parsed.motivatingTexts) {
    if (text.kind === 'dados' && !/fict[íi]c/i.test(text.sourceNote)) issues.push(`${text.label}: dados precisam da nota "Dados fictícios para fins didáticos".`)
  }
  if (request.rubric.kind === 'enem' && !/interven[çc][ãa]o/i.test(parsed.command)) issues.push('O comando do Ensino Médio precisa pedir proposta de intervenção.')
  const value = { ...parsed, focusSkills: parsed.focusSkills.map((skill) => ({ ...skill, code: skill.code.trim().toUpperCase() })) }
  return { value, issues }
}

/** Gera a proposta com a IA configurada no prova-tri; o professor sempre revisa antes de usar. */
export async function generateEssayPrompt(request: EssayPromptRequest): Promise<GeneratedEssayPrompt> {
  const result = await generateValidatedStructuredContent({
    context: 'essays/prompt-generation',
    prompt: buildEssayPromptInstruction(request),
    responseSchema: RESPONSE_SCHEMA,
    zodSchema: responseZod,
    validate: (parsed) => validateGeneratedEssayPrompt(parsed, request),
  })
  const { lines, minimum } = essaySheetLines(request.segment, request.gradeYear)
  return {
    ...result.value,
    motivatingTexts: result.value.motivatingTexts.map((text) => ({ ...text, origin: 'ia' as const })),
    genre: request.genre,
    lines,
    minimumLines: minimum,
  }
}
