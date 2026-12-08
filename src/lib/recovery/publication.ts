import { sql } from 'drizzle-orm'
import { generatedExams, recoveryRounds } from '@/db/schema'

type Publication = { printedAt: Date | null; finalizedAt: Date | null; provaDocId: string | null }

export function isPublishedRecoveryExam(exam: Publication, round: { approvedAt: Date | null }) {
  return Boolean(exam.provaDocId && (exam.printedAt ||
    (exam.finalizedAt && round.approvedAt && exam.finalizedAt <= round.approvedAt)))
}

// A aprovação anterior é mantida durante a inclusão. Documentos preparados
// para o novo aluno têm finalizedAt posterior e ainda não fazem parte do PDF.
export const publishedRecoveryExam = sql<boolean>`(
  ${generatedExams.provaDocId} is not null and
  (${generatedExams.printedAt} is not null or
    coalesce(${generatedExams.finalizedAt} <= ${recoveryRounds.approvedAt}, false))
)`

export const recoveryReviewRevision = sql<string>`md5(${generatedExams.id}::text || ':' || ${generatedExams.generationPayload}::text)`
