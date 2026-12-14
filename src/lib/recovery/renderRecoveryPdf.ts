import { mapInBatches } from '@/lib/exams/questionConcurrency'
import { exportDocPdfBytes } from '@/lib/docs/exportPdf'
import { markPrinted, printableExams, RecoveryError, type Viewer } from './recoveryService'
import { periodLabel } from './recoveryPlan'
import { buildRoomPdf } from './roomPdf'
import { recoverySheetPdf } from './recoverySheets'
import { isDriveNotFound, recreateRecoveryExamDocs } from './recoveryDocs'
import type { recoveryRounds } from '@/db/schema'

type Round = typeof recoveryRounds.$inferSelect

/** Exporta o Doc; se ele não existe mais no Drive, recria os documentos da prova e exporta o novo. */
async function exportOrRecreate<T>(round: Round, examId: number, studentName: string, load: (recreated?: { provaDocId: string; gabaritoDocId: string }) => Promise<T>) {
  try {
    return await load()
  } catch (error) {
    if (!isDriveNotFound(error)) throw error
  }
  try {
    const recreated = await recreateRecoveryExamDocs(examId, round)
    return await load(recreated)
  } catch (error) {
    console.error(`[recovery] não foi possível recriar o Doc da prova ${examId}:`, error)
    const reason = error instanceof RecoveryError ? `: ${error.message}` : ''
    throw new RecoveryError(`O documento da prova de ${studentName} não está mais no Google Drive e não foi possível recriá-lo${reason}. Tente de novo em alguns minutos.`, 502)
  }
}

export async function renderIndividualRecoveryPdf(round: Round, viewer: Viewer, examId: number) {
  const exam = (await printableExams(round)).find(item => item.examId === examId)
  if (!exam?.provaDocId || !exam.gabaritoDocId) {
    throw new RecoveryError('A prova e o gabarito precisam estar publicados neste lote.', 404)
  }
  const { provaDocId, gabaritoDocId, studentName } = exam
  const [prova, gabarito] = await exportOrRecreate(round, examId, studentName, recreated =>
    Promise.all([
      exportDocPdfBytes(recreated?.provaDocId ?? provaDocId),
      exportDocPdfBytes(recreated?.gabaritoDocId ?? gabaritoDocId),
    ]))
  const appendix = await recoverySheetPdf(exam, viewer.id)
  const header = `${round.classLabel} · ${round.subject} · ${periodLabel(round.bimester, round.semester)}`
  return buildRoomPdf([
    { studentName, pdf: prova, appendix },
    { studentName, pdf: gabarito, header: `${header} · GABARITO` },
  ], { header })
}

export async function renderRecoveryPdf(round: Round, viewer: Viewer, doc: 'prova' | 'gabarito') {
  const exams = await printableExams(round)
  if (!exams.length) throw new RecoveryError('Nenhuma prova aprovada neste lote.', 404)
  const printable = exams.flatMap(exam => {
    const docId = doc === 'prova' ? exam.provaDocId : exam.gabaritoDocId
    return docId ? [{ exam, docId }] : []
  })
  if (!printable.length) throw new RecoveryError('Nenhum documento disponível neste lote.', 404)

  // Prepara até três alunos por vez, mantendo a ordem usada na impressão.
  const entries = await mapInBatches(printable, async ({ exam, docId }) => {
    const pdf = await exportOrRecreate(round, exam.examId, exam.studentName, recreated =>
      exportDocPdfBytes(recreated ? (doc === 'prova' ? recreated.provaDocId : recreated.gabaritoDocId) : docId))
    const appendix = doc === 'prova' ? await recoverySheetPdf(exam, viewer.id) : undefined
    return { studentName: exam.studentName, pdf, appendix }
  }, 3)
  const header = `${round.classLabel} · ${round.subject} · ${periodLabel(round.bimester, round.semester)}${doc === 'gabarito' ? ' · GABARITO' : ''}`
  const pdf = await buildRoomPdf(entries, { header })
  if (doc === 'prova') await markPrinted(round, viewer, printable.map(({ exam }) => exam.examId))
  return pdf
}
