import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { ExamGenerationResult, ExamQuestion } from '@/lib/gemini/examSchema'
import type { CorrectionAnswer } from '@/types/correction'

export const SOLO_AUTOMATION_JOB_TYPES = ['classificar_solo_prova', 'classificar_solo_respostas'] as const
export const SOLO_AUTOMATIC_PREFIX = 'solo-automatico-v1:'
export const SOLO_ELIGIBLE_EXAM_STATUSES = ['aprovado', 'impresso', 'aplicado', 'parcialmente_corrigida', 'corrigido'] as const

export const soloJobPayloadSchema = z.object({
  examId: z.number().int().positive(),
  correctionId: z.number().int().positive().optional(),
  version: z.string().regex(/^[a-f0-9]{64}$/),
})
export type SoloJobPayload = z.infer<typeof soloJobPayloadSchema>

export function soloQuestionInput(question: ExamQuestion) {
  return {
    type: question.type,
    statement: question.statement,
    supportText: question.supportText,
    alternatives: question.alternatives?.map(({ letter, text, image }) => ({ letter, text, imageId: image?.driveFileId })),
    correctLetter: question.correctLetter,
    expectedAnswer: question.expectedAnswer,
    gradingCriteria: question.gradingCriteria,
    commentedResolution: question.commentedResolution,
    hasVisual: Boolean(question.hasImage || question.needsImage || question.image || question.alternatives?.some(({ image }) => image)),
  }
}

export function soloEvidenceFragments(text: string | null | undefined, maxChars: number) {
  const fragments: string[] = []
  let remaining = text?.slice(0, maxChars).trim() ?? ''
  while (remaining.length > 320) {
    const boundary = remaining.slice(0, 320).search(/[.!?]\s+(?![\s\S]*[.!?]\s)/)
    const space = remaining.lastIndexOf(' ', 320)
    const end = boundary > 100 ? boundary + 1 : space > 100 ? space : 320
    fragments.push(remaining.slice(0, end).trim())
    remaining = remaining.slice(end).trimStart()
  }
  if (remaining) fragments.push(remaining)
  return fragments
}

export function eligibleSoloAnswers(answers: CorrectionAnswer[]) {
  return Array.isArray(answers) ? answers.filter((answer) =>
    answer.type === 'descritiva' && typeof answer.finalGrade === 'number' && Boolean(answer.transcribedAnswer?.trim())) : []
}

export function soloInputVersion(payload: ExamGenerationResult, answers?: CorrectionAnswer[]) {
  const questions = Array.isArray(payload?.questions)
    ? payload.questions.map((question) => [question.number, soloQuestionInput(question), question.image?.driveFileId])
    : []
  const reviewedText = answers ? eligibleSoloAnswers(answers).map((answer) => [answer.questionNumber, answer.transcribedAnswer.trim()]) : null
  return createHash('sha256').update(JSON.stringify([SOLO_AUTOMATIC_PREFIX, questions, reviewedText])).digest('hex')
}

export function preservesSoloClassification(current: { status: string; promptVersion: string | null; source: string } | undefined, version: string) {
  if (!current) return false
  if (current.status === 'em_revisao') return true
  if (current.status !== 'aprovada') return false
  return !(current.source === 'AI' && current.promptVersion?.startsWith(SOLO_AUTOMATIC_PREFIX))
    || current.promptVersion === SOLO_AUTOMATIC_PREFIX + version
}
