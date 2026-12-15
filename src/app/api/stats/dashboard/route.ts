import { isQuestionImageApproved } from '@/lib/exams/questionOrigin'
import { NextResponse, type NextRequest } from 'next/server'
import { auth } from '@/auth/auth'
import { db } from '@/db/client'
import { and, eq, sql, type SQL } from 'drizzle-orm'
import { generatedExams } from '@/db/schema'
import type { ExamQuestion } from '@/lib/gemini/examSchema'
import { SEGMENT_LABELS } from '@/config/subjects'
import type { Segment } from '@/types/exam'
import { BLOOM_LEVELS } from '@/lib/gemini/examSchema'
import { getCurrentAcademicYear } from '@/lib/settings/academicYearSettings'

/** `?academicYear=todos` mostra todos os anos; sem o parâmetro, o ano vigente. */
const ALL_ACADEMIC_YEARS = 'todos'

/**
 * As contagens são feitas pelo PostgreSQL. Antes, cada visita trazia o
 * conteúdo inteiro de todas as provas (~1.400) só para contar questões; em
 * 14/12/2026 isso derrubou o web por memória e virou leitura em lotes, mas
 * ainda transferia todo o conteúdo. Agora só sobem os totais e, das questões
 * com imagem, os campos que isQuestionImageApproved lê.
 */

// Cada questão da prova vira uma linha `q`. Conteúdo sem lista de questões
// conta como prova sem questões, como no cálculo anterior.
const questionRows = sql`${generatedExams} CROSS JOIN LATERAL jsonb_array_elements(
  CASE WHEN jsonb_typeof(${generatedExams.generationPayload} -> 'questions') = 'array'
    THEN ${generatedExams.generationPayload} -> 'questions' ELSE '[]'::jsonb END
) AS q(value)`

/** Mesmo critério de "verdadeiro" do JavaScript (`if (q.campo)`). */
function truthy(value: SQL) {
  return sql`(CASE jsonb_typeof(${value})
    WHEN 'boolean' THEN (${value})::text = 'true'
    WHEN 'string' THEN (${value}) #>> '{}' <> ''
    WHEN 'number' THEN (${value})::text::numeric <> 0
    WHEN 'object' THEN true
    WHEN 'array' THEN true
    ELSE false END)`
}

const question = (key: string) => sql`(q.value -> ${sql.raw(`'${key}'`)})`

// Referências ao acervo/ENEM só importam por existirem: o conteúdo (que pode
// ser grande) não precisa sair do banco.
const presence = (key: string) => sql`CASE WHEN jsonb_typeof(${question(key)}) = 'object' THEN '{}'::jsonb ELSE ${question(key)} END`

export async function GET(req: NextRequest) {
  const session = await auth()
  if (!session?.user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })

  // O painel abre no ano letivo vigente; "todos" soma os anos (como era antes).
  const requested = req.nextUrl.searchParams.get('academicYear')
  const currentAcademicYear = await getCurrentAcademicYear()
  let academicYear: number | null = currentAcademicYear
  if (requested === ALL_ACADEMIC_YEARS) academicYear = null
  else if (requested) {
    academicYear = Number(requested)
    if (!Number.isInteger(academicYear) || academicYear < 2000 || academicYear > 2100) {
      return NextResponse.json({ error: 'Ano letivo inválido.' }, { status: 400 })
    }
  }
  const yearFilter = academicYear === null ? undefined : eq(generatedExams.academicYear, academicYear)

  const [groups, [questionTotals], bloomRows, imageRows, yearRows] = await Promise.all([
    db.select({
      status: generatedExams.status,
      segment: generatedExams.segment,
      gradeYear: generatedExams.gradeYear,
      subject: generatedExams.subject,
      total: sql<number>`count(*)::int`,
    }).from(generatedExams)
      .where(yearFilter)
      .groupBy(generatedExams.status, generatedExams.segment, generatedExams.gradeYear, generatedExams.subject)
      .orderBy(sql`min(${generatedExams.id})`),
    db.select({
      totalQuestions: sql<number>`count(*)::int`,
      bnccMapped: sql<number>`(count(*) FILTER (WHERE ${question('bnccStatus')} = '"mapeado"'::jsonb))::int`,
      questionsNeedingImage: sql<number>`(count(*) FILTER (WHERE ${truthy(question('needsImage'))}))::int`,
    }).from(questionRows)
      .where(yearFilter),
    db.select({
      level: sql<string>`q.value ->> 'bloomLevel'`,
      total: sql<number>`count(*)::int`,
    }).from(questionRows)
      .where(and(yearFilter, truthy(question('bloomLevel'))))
      .groupBy(sql`q.value ->> 'bloomLevel'`)
      .orderBy(sql`min(${generatedExams.id})`),
    db.select({
      question: sql<ExamQuestion>`jsonb_build_object(
        'source', ${question('source')},
        'image', ${question('image')},
        'acervoRef', ${presence('acervoRef')},
        'enemBankRef', ${presence('enemBankRef')}
      )`,
    }).from(questionRows)
      .where(and(yearFilter, truthy(question('image')))),
    db.selectDistinct({ year: generatedExams.academicYear }).from(generatedExams),
  ])

  let total = 0
  const byStatus: Record<string, number> = { rascunho: 0, atribuido: 0, em_andamento: 0, revisao_concluida: 0, aprovado: 0, impresso: 0, aplicado: 0, corrigido: 0 }
  const bySegment: Record<Segment, number> = { 'anos-iniciais': 0, 'anos-finais': 0, 'ensino-medio': 0 }
  const byGrade: Record<string, number> = {}
  const bySubject: Record<string, number> = {}
  for (const row of groups) {
    total += row.total
    byStatus[row.status] = (byStatus[row.status] ?? 0) + row.total
    bySegment[row.segment] = (bySegment[row.segment] ?? 0) + row.total
    const gradeLabel = `${row.gradeYear}º ano`
    byGrade[gradeLabel] = (byGrade[gradeLabel] ?? 0) + row.total
    bySubject[row.subject] = (bySubject[row.subject] ?? 0) + row.total
  }

  const bloomCounts: Record<string, number> = Object.fromEntries(BLOOM_LEVELS.map((l) => [l, 0]))
  for (const row of bloomRows) bloomCounts[row.level] = (bloomCounts[row.level] ?? 0) + row.total

  const totalQuestions = questionTotals?.totalQuestions ?? 0
  const bnccMapped = questionTotals?.bnccMapped ?? 0
  const imagesApproved = imageRows.filter((row) => isQuestionImageApproved(row.question)).length

  return NextResponse.json({
    total,
    byStatus,
    bySegment: Object.fromEntries(
      (Object.keys(bySegment) as Segment[]).map((s) => [SEGMENT_LABELS[s], bySegment[s]]),
    ),
    byGrade,
    bySubject,
    bloomCounts,
    totalQuestions,
    bnccMappedPct: totalQuestions ? Math.round((bnccMapped / totalQuestions) * 100) : 0,
    questionsNeedingImage: questionTotals?.questionsNeedingImage ?? 0,
    imagesApproved,
    academicYear,
    currentAcademicYear,
    academicYears: [...new Set([currentAcademicYear, ...yearRows.map((row) => row.year)])].sort((a, b) => b - a),
  })
}
