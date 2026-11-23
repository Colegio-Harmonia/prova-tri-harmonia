import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/auth/auth'
import { aiFailureResponse } from '@/lib/ai/routeFailure'
import { buildEssayRubric } from '@/lib/essays/essayRubric'
import { ESSAY_GENRES, generateEssayPrompt } from '@/lib/essays/essayPromptGenerator'
import { loadPlannedEssayUnits } from '@/lib/essays/plannedEssayUnits'

const bodySchema = z.object({
  academicYear: z.number().int().min(2025).max(2100),
  segment: z.enum(['anos-finais', 'ensino-medio']),
  gradeYear: z.number().int(),
  bimester: z.number().int().min(1).max(4),
  genre: z.string().min(1),
  themeHint: z.string().max(300).optional(),
})

// Gera uma proposta de redação (protótipo): nada é salvo; o professor revisa a prévia.
export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.email) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })

  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Dados inválidos para gerar a proposta.' }, { status: 400 })
  const input = parsed.data
  if (!ESSAY_GENRES[input.segment].includes(input.genre)) return NextResponse.json({ error: 'Gênero não disponível para esta série.' }, { status: 400 })
  const validGrade = input.segment === 'ensino-medio' ? input.gradeYear >= 1 && input.gradeYear <= 3 : input.gradeYear >= 6 && input.gradeYear <= 9
  if (!validGrade) return NextResponse.json({ error: 'Série fora do escopo da redação.' }, { status: 400 })

  const units = await loadPlannedEssayUnits({ academicYear: input.academicYear, segment: input.segment, gradeYear: input.gradeYear, bimester: input.bimester })
  const rubric = buildEssayRubric({ segment: input.segment, gradeYear: input.gradeYear, bimester: input.bimester, units })

  try {
    const prompt = await generateEssayPrompt({
      segment: input.segment,
      gradeYear: input.gradeYear,
      bimester: input.bimester,
      genre: input.genre,
      themeHint: input.themeHint,
      unitTitles: units.map((unit) => unit.unitTitle),
      rubric,
    })
    return NextResponse.json({ prompt, rubric })
  } catch (error) {
    return aiFailureResponse(error, 'A IA devolveu uma proposta que não passou na validação. Nada foi salvo; tente gerar de novo.')
  }
}
