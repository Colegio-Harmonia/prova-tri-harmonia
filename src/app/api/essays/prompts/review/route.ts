import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/auth/auth'
import { aiFailureResponse } from '@/lib/ai/routeFailure'
import { essayPromptDraftSchema } from '@/lib/essays/essayPromptDraft'
import { reviewEssayPrompt } from '@/lib/essays/essayPromptReview'
import { draftHash } from '@/lib/essays/essayPromptStore'
import { buildEssayRubric } from '@/lib/essays/essayRubric'
import { loadPlannedEssayUnits } from '@/lib/essays/plannedEssayUnits'

const bodySchema = z.object({
  academicYear: z.number().int().min(2025).max(2100),
  segment: z.enum(['anos-finais', 'ensino-medio']),
  gradeYear: z.number().int(),
  bimester: z.number().int().min(1).max(4),
  draft: essayPromptDraftSchema,
})

// Revisa a proposta editada pela professora (regras fixas + agente de IA). Nada é salvo.
export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.email) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })

  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'A proposta tem campos inválidos ou longos demais.' }, { status: 400 })
  const input = parsed.data
  const validGrade = input.segment === 'ensino-medio' ? input.gradeYear >= 1 && input.gradeYear <= 3 : input.gradeYear >= 6 && input.gradeYear <= 9
  if (!validGrade) return NextResponse.json({ error: 'Série fora do escopo da redação.' }, { status: 400 })

  const units = await loadPlannedEssayUnits({ academicYear: input.academicYear, segment: input.segment, gradeYear: input.gradeYear, bimester: input.bimester })
  const rubric = buildEssayRubric({ segment: input.segment, gradeYear: input.gradeYear, bimester: input.bimester, units })

  try {
    const review = await reviewEssayPrompt({ segment: input.segment, gradeYear: input.gradeYear, bimester: input.bimester, draft: input.draft, rubric })
    return NextResponse.json({ review: { ...review, draftHash: draftHash(input.draft), reviewedAt: new Date().toISOString() } })
  } catch (error) {
    return aiFailureResponse(error, 'A revisão da IA não passou na validação. Nada foi alterado; tente revisar de novo.')
  }
}
