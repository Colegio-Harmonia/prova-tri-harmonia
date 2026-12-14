import { NextRequest, NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { auth } from '@/auth/auth'
import { db } from '@/db/client'
import { essaySubmissions } from '@/db/schema'
import { currentUserByEmail, EssayStoreError } from '@/lib/essays/essayPromptStore'
import { essayErrorResponse } from '@/lib/essays/essayRouteErrors'
import { loadSubmissionContext } from '@/lib/essays/essaySubmissionStore'
import { lineText, respaceLine } from '@/lib/essays/essayTranscription'

const bodySchema = z.object({ lines: z.array(z.object({ number: z.number().int().min(1).max(40), text: z.string().max(400) })).max(40) })

// O professor corrige a transcrição. Linhas alteradas ganham posições novas; a análise anterior é descartada.
export async function PUT(req: NextRequest, props: { params: Promise<{ submissionId: string }> }) {
  const session = await auth()
  if (!session?.user?.email) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })
  const submissionId = Number((await props.params).submissionId)
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!Number.isInteger(submissionId) || !parsed.success) return NextResponse.json({ error: 'Dados inválidos' }, { status: 400 })
  try {
    const { submission, transcription } = await loadSubmissionContext(await currentUserByEmail(session.user.email), submissionId)
    if (submission.status === 'aprovada') throw new EssayStoreError(409, 'A correção já foi aprovada.')
    if (!transcription) throw new EssayStoreError(409, 'Transcreva a redação antes de editar.')
    const edits = new Map(parsed.data.lines.map((line) => [line.number, line.text.trim()]))
    let changed = false
    const lines = transcription.lines.map((line) => {
      const text = edits.get(line.number)
      if (text === undefined || text === lineText(line)) return line
      changed = true
      return respaceLine(line, text)
    })
    if (!changed) return NextResponse.json({ transcription })
    const next = { ...transcription, lines, editedByTeacher: true }
    await db.update(essaySubmissions).set({ transcription: next, analysis: null, teacherReview: null, status: 'transcrita', updatedAt: new Date() }).where(eq(essaySubmissions.id, submissionId))
    return NextResponse.json({ transcription: next })
  } catch (error) {
    return essayErrorResponse(error)
  }
}
