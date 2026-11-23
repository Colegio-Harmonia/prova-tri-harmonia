import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/auth/auth'
import { essayPromptDraftSchema } from '@/lib/essays/essayPromptDraft'
import { createEssayPrompt, currentUserByEmail, EssayStoreError, type StoredReview } from '@/lib/essays/essayPromptStore'

const findingSchema = z.object({
  target: z.string(),
  severity: z.enum(['bloqueia', 'atencao', 'sugestao']),
  issue: z.string(),
  suggestion: z.string(),
  replacement: z.string().optional(),
  source: z.enum(['regra', 'ia']),
})
const bodySchema = z.object({
  academicYear: z.number().int().min(2025).max(2100),
  segment: z.enum(['anos-finais', 'ensino-medio']),
  gradeYear: z.number().int(),
  bimester: z.number().int().min(1).max(4),
  draft: essayPromptDraftSchema,
  review: z.object({
    verdict: z.enum(['adequada', 'ajustes_recomendados', 'precisa_corrigir']),
    summary: z.string(),
    findings: z.array(findingSchema),
    draftHash: z.string(),
    reviewedAt: z.string(),
  }),
})

// Salva a proposta revisada. O servidor confere que o draft é o mesmo que o agente revisou.
export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.email) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'A proposta tem campos inválidos.' }, { status: 400 })
  const input = parsed.data
  const validGrade = input.segment === 'ensino-medio' ? input.gradeYear >= 1 && input.gradeYear <= 3 : input.gradeYear >= 6 && input.gradeYear <= 9
  if (!validGrade) return NextResponse.json({ error: 'Série fora do escopo da redação.' }, { status: 400 })
  try {
    const user = await currentUserByEmail(session.user.email)
    const id = await createEssayPrompt(user, { ...input, review: input.review as StoredReview })
    return NextResponse.json({ id }, { status: 201 })
  } catch (error) {
    if (error instanceof EssayStoreError) return NextResponse.json({ error: error.message }, { status: error.status })
    throw error
  }
}
