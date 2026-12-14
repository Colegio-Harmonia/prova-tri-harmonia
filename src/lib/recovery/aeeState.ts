import type { ExamGenerationResult, ExamQuestion } from '@/lib/gemini/examSchema'

export type RecoveryAeeItem = { question: ExamQuestion; notes: string; replacementSource?: ExamQuestion }
export type RecoveryAeeState = {
  source: string
  version: number
  items: RecoveryAeeItem[]
  /** Formato gravado antes de permitir propostas por questão. */
  proposal?: RecoveryAeeItem
  proposals?: RecoveryAeeItem[]
  approved: boolean
  orientation?: string
  publishedVersion?: number
}

export function pendingRecoveryProposals(state?: RecoveryAeeState | null): RecoveryAeeItem[] {
  return state?.proposals ?? (state?.proposal ? [state.proposal] : [])
}

export function adaptedRecoveryPayload(base: ExamGenerationResult, state: RecoveryAeeState): ExamGenerationResult {
  return { ...base, questions: state.items.map(item => item.question) }
}

export const RECOVERY_AEE_TITLE = 'Prova de recuperação adaptada para estudante integrado ao AEE'
