import { NextRequest, NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { auth } from '@/auth/auth'
import { db } from '@/db/client'
import { essaySubmissions } from '@/db/schema'
import { gradeTeacherReview, teacherReviewSchema } from '@/lib/essays/essayGrading'
import { currentUserByEmail, EssayStoreError } from '@/lib/essays/essayPromptStore'
import { essayErrorResponse } from '@/lib/essays/essayRouteErrors'
import { loadSubmissionContext } from '@/lib/essays/essaySubmissionStore'
import { enqueueFeedbackPrep } from '@/lib/essays/essayFeedbackPrep'

const bodySchema = z.object({ review: teacherReviewSchema, approve: z.boolean().default(false), reopen: z.boolean().default(false) })

// Salva a correção do professor; com approve, confere os níveis e grava a nota final.
export async function PUT(req: NextRequest, props: { params: Promise<{ submissionId: string }> }) {
  const session = await auth()
  if (!session?.user?.email) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })
  const submissionId = Number((await props.params).submissionId)
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!Number.isInteger(submissionId) || !parsed.success) return NextResponse.json({ error: 'Dados inválidos' }, { status: 400 })
  try {
    const user = await currentUserByEmail(session.user.email)
    const { submission, rubric, transcription } = await loadSubmissionContext(user, submissionId)
    if (!transcription) throw new EssayStoreError(409, 'Transcreva a redação antes de corrigir.')
    if (submission.status === 'aprovada' && !parsed.data.reopen) throw new EssayStoreError(409, 'A correção já foi aprovada. Reabra para alterar.')
    const now = new Date()
    if (parsed.data.reopen) {
      // A nota que está no Classroom deixa de valer: o painel volta a pedir o lançamento.
      await db.update(essaySubmissions).set({ status: submission.analysis ? 'analisada' : 'transcrita', finalGrade: null, approvedAt: null, approvedBy: null, gradeReturnedAt: null, updatedAt: now }).where(eq(essaySubmissions.id, submissionId))
      return NextResponse.json({ status: submission.analysis ? 'analisada' : 'transcrita' })
    }
    const review = parsed.data.review
    const wordsPerLine = new Map(transcription.lines.map((line) => [line.number, line.words.length]))
    if (review.manualMarks.some((mark) => mark.wordEnd < mark.wordStart || mark.wordEnd >= (wordsPerLine.get(mark.line) ?? 0))) throw new EssayStoreError(400, 'Há marca apontando para palavra que não existe na transcrição.')
    if (!parsed.data.approve) {
      await db.update(essaySubmissions).set({ teacherReview: review, updatedAt: now }).where(eq(essaySubmissions.id, submissionId))
      return NextResponse.json({ status: submission.status })
    }
    const { grade, missing } = gradeTeacherReview(rubric, review)
    if (missing.length) throw new EssayStoreError(409, `Defina o nível de: ${missing.join(', ')}.`)
    await db.update(essaySubmissions).set({ teacherReview: review, finalGrade: grade, status: 'aprovada', approvedBy: user.id, approvedAt: now, updatedAt: now }).where(eq(essaySubmissions.id, submissionId))
    // Devolutiva em PDF já sai pronta para o lançamento no Classroom; falha aqui não desfaz a aprovação.
    await enqueueFeedbackPrep(user.id, submissionId).catch((error) => console.warn('[essays/review] devolutiva não enfileirada:', error instanceof Error ? error.message : error))
    return NextResponse.json({ status: 'aprovada', grade })
  } catch (error) {
    return essayErrorResponse(error)
  }
}
