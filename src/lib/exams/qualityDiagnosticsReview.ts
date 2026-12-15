import type { ExamGenerationResult } from '@/lib/gemini/examSchema'
import type { QualityDiagnostic } from './qualityDiagnostics'

// Leitura dos diagnósticos de qualidade já gravados na prova. Sem zod nem
// qualquer valor de qualityDiagnostics.ts (só tipos): a tela de revisão
// importa daqui e não carrega a biblioteca de validação (12,6 KiB gzip).

export function diagnosticsForQuestion(payload: ExamGenerationResult, questionNumber: number): QualityDiagnostic[] {
  const result = payload.metadata.qualityTest?.reports?.at(-1)?.results.find((result) => result.questionNumber === questionNumber)
  const question = payload.questions.find((item) => item.number === questionNumber)
  // A provider failure is operational, never a pedagogical finding for the teacher.
  if (question?.source === 'enem_bank' && !['official_bank_verified', 'official_bank_invalid'].includes(result?.auditStatus ?? '')) return []
  return (result?.diagnostics ?? []).filter((item) => !(result?.auditStatus === 'jev_unavailable' && item.fields.length === 0))
}

export function humanReviewDiagnostics(payload: ExamGenerationResult): Array<{ questionNumber: number; diagnostic: QualityDiagnostic; acknowledged: boolean }> {
  return payload.questions.flatMap((question) => diagnosticsForQuestion(payload, question.number)
    .filter((item) => item.severity === 'revisao_humana' && item.blocksApproval)
    .map((item) => ({ questionNumber: question.number, diagnostic: item, acknowledged: question.review?.adequacy === 'adequada' })))
}

export function humanReviewApprovalBlocks(payload: ExamGenerationResult): string[] {
  return humanReviewDiagnostics(payload)
    .filter((item) => !item.acknowledged)
    .map((item) => `Questão ${item.questionNumber}: ${item.diagnostic.message}`)
}
