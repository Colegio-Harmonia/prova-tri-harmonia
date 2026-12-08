import { and, eq } from 'drizzle-orm'
import { db } from '@/db/client'
import { generatedExams, recoveryRounds, recoveryStudents } from '@/db/schema'
import { generateExamDocs } from '@/lib/docs/generateExamDocs'
import type { ExamGenerationResult } from '@/lib/gemini/examSchema'
import { sourceFingerprint } from './aeeService'
import { adaptedRecoveryPayload, pendingRecoveryProposals } from './aeeState'
import { periodLabel } from './recoveryPlan'
import { RecoveryError } from './recoveryService'

// Em 02/12/2026 seis Docs de prova de recuperação (lotes 7, 9, 37 e 38)
// sumiram do Drive compartilhado — 404 para a conta de serviço, fora da
// lixeira, sem registro na Drive Activity — e voltaram a sumir minutos depois
// de recriados. Gabarito e mapa da mesma geração ficaram. Como o PDF da sala
// junta todas as provas, um único Doc ausente derrubava o download do lote.
// Aqui o Doc é recriado a partir do payload salvo, com os mesmos parâmetros
// de approveRound, e o PDF é montado logo em seguida.

type Round = typeof recoveryRounds.$inferSelect

export function isDriveNotFound(error: unknown) {
  const { code, status, response } = (error ?? {}) as { code?: number | string; status?: number; response?: { status?: number } }
  return Number(response?.status ?? status ?? code) === 404
}

/**
 * Recria prova, gabarito e mapa de uma prova de recuperação e grava os novos
 * IDs. Status, datas e publicação não mudam. Prova AEE só é recriada na
 * versão adaptada já aprovada e publicada.
 */
export async function recreateRecoveryExamDocs(examId: number, round: Round) {
  const exam = await db.query.generatedExams.findFirst({ where: eq(generatedExams.id, examId) })
  const student = await db.query.recoveryStudents.findFirst({
    where: and(eq(recoveryStudents.roundId, round.id), eq(recoveryStudents.examId, examId)),
    columns: { aeeAdaptation: true },
  })
  if (!exam || !student) throw new RecoveryError(`Prova ${examId} não pertence a este lote.`, 404)
  const adaptation = student.aeeAdaptation
  if (adaptation && (!adaptation.approved || adaptation.publishedVersion !== adaptation.version ||
    pendingRecoveryProposals(adaptation).length || sourceFingerprint(exam.generationPayload) !== adaptation.source)) {
    throw new RecoveryError('a versão adaptada precisa ser aprovada de novo antes de recriar o documento', 409)
  }
  const original = exam.generationPayload as ExamGenerationResult
  const docs = await generateExamDocs(adaptation ? adaptedRecoveryPayload(original, adaptation) : original, {
    segment: exam.segment, gradeYear: exam.gradeYear, subject: exam.subject, bimester: exam.bimester,
    examKind: 'recuperacao', recoveryAee: Boolean(adaptation), nameSuffix: `nº ${exam.id}`,
    periodLabel: periodLabel(round.bimester, round.semester),
  })
  await db.update(generatedExams).set({
    driveFolderId: docs.driveFolderId, provaDocId: docs.prova.docId, provaDocUrl: docs.prova.url,
    gabaritoDocId: docs.gabarito.docId, gabaritoDocUrl: docs.gabarito.url, mapaDocId: docs.mapa.docId, mapaDocUrl: docs.mapa.url,
  }).where(eq(generatedExams.id, exam.id))
  console.warn('[recovery] Doc ausente no Drive; documentos recriados', { roundId: round.id, examId, provaDocId: docs.prova.docId })
  return { provaDocId: docs.prova.docId, gabaritoDocId: docs.gabarito.docId }
}
