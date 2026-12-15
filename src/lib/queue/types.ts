import { z } from 'zod'
import { ASSESSMENT_KINDS, type GenerationJobStatus } from '@/db/schema'
import { ACTIVITY_MAX_QUESTIONS, ACTIVITY_QUESTION_LIMIT_MESSAGE } from '@/lib/exams/activityPrintLimits'

const curriculumPlanItemSchema = z.object({
  // rowIndex vem da planilha e pode começar em 0.
  unitRowIndex: z.number().int().min(0),
  questionCount: z.number().int().min(0).max(30),
  priority: z.enum(['alta', 'media', 'baixa']),
  visualAid: z.enum(['auto', 'obrigatorio', 'sem_imagem']),
})

// Payload do job 'gerar_prova' — espelha o body da rota síncrona
// /api/exams/generate (mesmas regras: total de questões entre 10 e 30
// somando IA + banco ENEM). O worker revalida com este schema antes de
// executar: payload em JSONB não tem garantia de shape no banco.
export const gerarProvaJobPayloadSchema = z
  .object({
    segment: z.enum(['anos-iniciais', 'anos-finais', 'ensino-medio']),
    gradeYear: z.number().int(),
    academicYear: z.number().int().min(2020).max(2100).optional(),
    subject: z.string().min(1),
    generationEngine: z.literal('whole-exam-v1').optional(),
    bimester: z.number().int().min(1).max(4).optional(),
    questionCount: z.number().int().min(0).max(30),
    questionSource: z.enum(['acervo', 'ia']).optional(),
    objectivePercentage: z.number().int().min(0).max(100).optional().default(70),
    enemBankQuestionIds: z.array(z.number().int()).max(30).optional().default([]),
    classLabel: z.string().min(1).optional(),
    assessmentKind: z.enum(ASSESSMENT_KINDS).optional().default('padrao'),
    contentPlan: z.array(curriculumPlanItemSchema).max(60).optional(),
    assignedTo: z.number().int().positive().optional(),
    // Planejamento aprovado selecionado na aba Planejamentos.
    curriculumPlanId: z.number().int().positive().optional(),
    curriculumPlanVersionId: z.number().int().positive().optional(),
    contentPlanIncludesEnem: z.boolean().optional(),
    // Prova de recuperação individual (src/lib/recovery/): planejamentos do
    // período (semestre/ano juntam vários), habilidades fracas do aluno e o
    // vínculo com recovery_students.
    curriculumPlanIds: z.array(z.number().int().positive()).min(1).max(8).optional(),
    focusBnccCodes: z.array(z.string().min(3).max(40)).min(1).max(60).optional(),
    recoveryStudentId: z.number().int().positive().optional(),
  })
  .refine((v) => v.questionCount + v.enemBankQuestionIds.length >= 10 && v.questionCount + v.enemBankQuestionIds.length <= 30, {
    message: 'O total de questões (acervo ou IA + banco ENEM) precisa ficar entre 10 e 30.',
  })
  .refine((v) => v.assessmentKind === 'padrao' || v.segment === 'ensino-medio', {
    message: 'Simulado ENEM só existe no Ensino Médio.',
  })
  .refine((v) => v.assessmentKind !== 'enem' || v.enemBankQuestionIds.length > 0, {
    message: 'Simulado ENEM precisa incluir ao menos uma questão real do banco ENEM.',
  })

export type GerarProvaJobPayload = z.infer<typeof gerarProvaJobPayloadSchema>

export const gerarImagensProvaJobPayloadSchema = z.object({
  examId: z.number().int().positive(),
}).strict()

export type GerarImagensProvaJobPayload = z.infer<typeof gerarImagensProvaJobPayloadSchema>

/** Questão adicional solicitada na revisão; é gerada e auditada antes de entrar na prova. */
export const adicionarQuestaoJobPayloadSchema = z.object({
  examId: z.number().int().positive(),
  questionNumber: z.number().int().positive(),
  bnccCode: z.string().trim().regex(/^[A-Z]{2}\d{2}[A-Z]{2,4}\d{2,3}$/i),
  questionType: z.enum(['objetiva', 'descritiva']),
  unitRowIndex: z.number().int().min(0),
}).strict()

export type AdicionarQuestaoJobPayload = z.infer<typeof adicionarQuestaoJobPayloadSchema>

// Payload do job 'pontuar_prova' (Subtarefa 2) — pontua todas as
// correções 'revisado' da prova, na escala do scoring_method dela.
export const pontuarProvaJobPayloadSchema = z.object({
  examId: z.number().int().positive(),
})

export type PontuarProvaJobPayload = z.infer<typeof pontuarProvaJobPayloadSchema>

// Um job carrega somente identificadores opacos. A imagem e a resposta do
// aluno continuam no armazenamento privado e são acessadas pelo worker.
export const transcreverScanJobPayloadSchema = z.object({
  examId: z.number().int().positive(),
  pageId: z.number().int().positive(),
  questionNumber: z.number().int().positive().optional(),
  questionNumbers: z.array(z.number().int().positive()).min(1).max(20).optional(),
}).strict().refine((payload) => Boolean(payload.questionNumber) !== Boolean(payload.questionNumbers), {
  message: 'O job precisa informar questionNumber ou questionNumbers.',
})

export type TranscreverScanJobPayload = z.infer<typeof transcreverScanJobPayloadSchema>

// Processa localmente um upload PTR1 já arquivado. O formato mantém os IDs e
// QR codes das folhas históricas; somente o leitor e o encadeamento mudam.
export const processarScanJobPayloadSchema = z.object({
  uploadId: z.number().int().positive(),
  examId: z.number().int().positive(),
  attemptId: z.number().int().positive(),
  // Optional only for jobs created before the per-page queue. New jobs always
  // carry it so a slow page cannot block the rest of the upload.
  pageId: z.number().int().positive().optional(),
}).strict()

export type ProcessarScanJobPayload = z.infer<typeof processarScanJobPayloadSchema>

// Payload do job 'gerar_reforco_enem' (Módulo 3) — atividade de reforço
// por habilidade INEP, só Ensino Médio, questões do banco real. Sem regra
// 12-15/60-40: quantidade livre entre 3 e 30.
export const gerarReforcoEnemJobPayloadSchema = z.object({
  gradeYear: z.number().int().min(1).max(3),
  academicYear: z.number().int().min(2020).max(2100).optional(),
  subject: z.string().min(1),
  enemSkills: z.array(z.string().regex(/^H\d{1,2}$/i, 'Habilidade deve ser H1-H30')).min(1).max(10),
  // Recorte opcional para trabalhar uma edição específica do ENEM. Ausente
  // significa usar o banco inteiro, mantendo o comportamento anterior.
  enemQuestionYear: z.number().int().min(2009).max(2100).optional(),
  questionCount: z.number().int().min(3).max(30),
  classLabel: z.string().min(1).optional(),
  classroomCourseId: z.string().min(1).optional(),
})

export type GerarReforcoEnemJobPayload = z.infer<typeof gerarReforcoEnemJobPayloadSchema>

type ActivitySegment = 'anos-iniciais' | 'anos-finais' | 'ensino-medio'

export function isActivityGradeCompatible(segment: ActivitySegment, gradeYear: number) {
  return (segment === 'anos-iniciais' && gradeYear >= 2 && gradeYear <= 5) ||
    (segment === 'anos-finais' && gradeYear >= 6 && gradeYear <= 9) ||
    (segment === 'ensino-medio' && gradeYear >= 1 && gradeYear <= 3)
}

// Atividades formativas da Educação Básica. A BNCC é obrigatória: ela
// define o recorte de geração e é exibida na descrição do Classroom.
// Sem teto artificial de habilidades: a própria planilha do bimestre limita
// o conjunto, e o professor escolhe livremente o recorte (a UI não trava
// seleção). O worker revalida com este mesmo schema.
export const gerarAtividadeJobPayloadSchema = z.object({
  generationEngine: z.literal('whole-exam-v1').optional(),
  segment: z.enum(['anos-iniciais', 'anos-finais', 'ensino-medio']),
  gradeYear: z.number().int().min(1).max(9),
  academicYear: z.number().int().min(2020).max(2100).optional(),
  subject: z.string().min(1),
  bimester: z.number().int().min(1).max(4).optional(),
  questionCount: z.number().int().min(1).max(30),
  pedagogicalIntent: z.enum(['formativa', 'recuperacao']).optional().default('formativa'),
  bnccCodes: z.array(z.string().min(3)).min(1),
  // Matriz opcional para compatibilidade com atividades já enfileiradas.
  // Quando presente, distribui exatamente as questões entre as habilidades.
  bnccPlan: z.array(z.object({
    code: z.string().trim().min(3).max(40),
    questionCount: z.number().int().min(1).max(30),
  })).min(1).max(60).optional(),
  classLabel: z.string().min(1).max(120).optional(),
  classroomCourseId: z.string().min(1).optional(),
  // Presente só na prova de recuperação individual (recovery_students.id):
  // o worker grava a prova como 'recuperacao' e a liga ao aluno do lote.
  recoveryStudentId: z.number().int().positive().optional(),
}).refine((payload) => isActivityGradeCompatible(payload.segment, payload.gradeYear), {
  message: 'A série precisa pertencer ao segmento selecionado.',
  path: ['gradeYear'],
}).refine((payload) => Boolean(payload.recoveryStudentId) || payload.questionCount <= ACTIVITY_MAX_QUESTIONS, {
  // Atividade impressa: as objetivas precisam caber no cartão-resposta.
  // Lotes antigos de recuperação seguem a regra própria do lote.
  message: ACTIVITY_QUESTION_LIMIT_MESSAGE,
  path: ['questionCount'],
}).superRefine((payload, ctx) => {
  if (!payload.bnccPlan) return
  const codes = payload.bnccPlan.map((item) => item.code.trim().toUpperCase())
  if (new Set(codes).size !== codes.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['bnccPlan'], message: 'Cada habilidade BNCC pode aparecer apenas uma vez na matriz.' })
  }
  const total = payload.bnccPlan.reduce((sum, item) => sum + item.questionCount, 0)
  if (total !== payload.questionCount) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['bnccPlan'], message: 'A soma da matriz BNCC deve ser igual à quantidade de questões.' })
  }
})

export type GerarAtividadeJobPayload = z.infer<typeof gerarAtividadeJobPayloadSchema>

// Payload do job 'adaptar_prova' (Módulo 4) — a linha de adapted_exams já
// existe (criada pela rota, status 'gerando'); o job só executa o motor e
// atualiza a linha. Retry reusa a mesma linha, sem duplicar adaptação.
export const adaptarProvaJobPayloadSchema = z.object({
  adaptedExamId: z.number().int().positive(),
})

export type AdaptarProvaJobPayload = z.infer<typeof adaptarProvaJobPayloadSchema>

// Decisão de retry após falha de execução. `attempts` já foi incrementado
// no claim (conta a tentativa que acabou de falhar) — se ainda há
// tentativas sobrando, o job volta pra fila; senão vira erro definitivo.
export function nextStatusAfterFailure(attempts: number, maxAttempts: number, retryable = true): Extract<GenerationJobStatus, 'pendente' | 'erro'> {
  return retryable && attempts < maxAttempts ? 'pendente' : 'erro'
}
