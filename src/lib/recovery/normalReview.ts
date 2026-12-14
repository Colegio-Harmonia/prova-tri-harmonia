import { eq, and } from 'drizzle-orm'
import { db } from '@/db/client'
import { generatedExams, recoveryRounds, recoveryStudents } from '@/db/schema'
import { getRound, RecoveryError, type Viewer } from './recoveryService'
import { consultarSituacoesAee } from './harmohubAee'
import { recoveryReviewRevision, isPublishedRecoveryExam } from './publication'

function canReview(round: { status: string; approvalJob?: { state: string } | null }) {
  return round.status === 'aberto' || (round.status === 'em_aprovacao' && round.approvalJob?.state !== 'pendente')
}

export async function normalRecoveryReview(examId: number, viewer: Viewer) {
  const [entry] = await db.select({
    student: recoveryStudents, round: recoveryRounds, revision: recoveryReviewRevision,
    printedAt: generatedExams.printedAt, finalizedAt: generatedExams.finalizedAt, provaDocId: generatedExams.provaDocId,
  }).from(recoveryStudents)
    .innerJoin(recoveryRounds, eq(recoveryRounds.id, recoveryStudents.roundId))
    .innerJoin(generatedExams, eq(generatedExams.id, recoveryStudents.examId))
    .where(and(eq(generatedExams.id, examId), eq(recoveryStudents.status, 'gerada'))).limit(1)
  if (!entry || entry.student.aeeAdaptation || (viewer.id !== entry.round.createdBy && !['coordenacao','direcao'].includes(viewer.role))) return null
  const published = isPublishedRecoveryExam(entry, entry.round)
  return { roundId: entry.round.id, editable: !published && canReview(entry.round),
    approved: published || entry.student.normalReviewHash === entry.revision, revision: entry.revision }
}

export async function approveNormalRecoveryReview(examId: number, revision: string, viewer: Viewer) {
  const student = await db.query.recoveryStudents.findFirst({ where: eq(recoveryStudents.examId, examId) })
  if (!student) throw new RecoveryError('Prova de recuperação indisponível.', 404)
  const round = await getRound(student.roundId, viewer)
  const status = (await consultarSituacoesAee([{ classroomStudentId: student.classroomStudentId, name: student.studentName }])).get(student.classroomStudentId)
  if (status !== 'comum') throw new RecoveryError('Confira a situação AEE do aluno antes de aprovar esta revisão.', 409)
  await db.transaction(async tx => {
    const [lockedRound] = await tx.select().from(recoveryRounds).where(eq(recoveryRounds.id, round.id)).for('update')
    const [lockedStudent] = await tx.select().from(recoveryStudents).where(eq(recoveryStudents.id, student.id)).for('update')
    if (!lockedRound || !canReview(lockedRound) || lockedStudent?.status !== 'gerada' ||
        lockedStudent.examId !== examId || lockedStudent.aeeAdaptation) {
      throw new RecoveryError('A prova já saiu desta etapa de revisão.', 409)
    }
    const [exam] = await tx.select({
      revision: recoveryReviewRevision, printedAt: generatedExams.printedAt, finalizedAt: generatedExams.finalizedAt,
      provaDocId: generatedExams.provaDocId,
    }).from(generatedExams).where(eq(generatedExams.id, examId)).for('update')
    if (!exam || isPublishedRecoveryExam(exam, lockedRound) || exam.revision !== revision) {
      throw new RecoveryError('A prova mudou. Confira a versão atual antes de aprovar.', 409)
    }
    await tx.update(recoveryStudents).set({ normalReviewHash: revision, updatedAt: new Date() }).where(eq(recoveryStudents.id, student.id))
  })
}
