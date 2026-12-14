// Painel inicial: as contagens feitas no PostgreSQL precisam dar exatamente o
// mesmo resultado do cálculo anterior, que lia o conteúdo de todas as provas.

import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createTestDb, pgliteInstalled } from '@/test/pgliteDb'
import { isQuestionImageApproved } from '@/lib/exams/questionOrigin'
import { BLOOM_LEVELS, type ExamGenerationResult } from '@/lib/gemini/examSchema'
import { SEGMENT_LABELS } from '@/config/subjects'
import type { Segment } from '@/types/exam'

const state: { db?: unknown } = {}
vi.mock('@/db/client', () => ({ get db() { return state.db } }))
vi.mock('@/auth/auth', () => ({ auth: async () => ({ user: { email: 'c@x' } }) }))

type Row = { status: string; segment: Segment; grade_year: number; subject: string; generation_payload: unknown }

/** O cálculo como era antes (lendo o conteúdo de cada prova), para comparar. */
function previousCalculation(rows: Row[]) {
  let total = 0
  const byStatus: Record<string, number> = { rascunho: 0, atribuido: 0, em_andamento: 0, revisao_concluida: 0, aprovado: 0, impresso: 0, aplicado: 0, corrigido: 0 }
  const bySegment: Record<Segment, number> = { 'anos-iniciais': 0, 'anos-finais': 0, 'ensino-medio': 0 }
  const byGrade: Record<string, number> = {}
  const bySubject: Record<string, number> = {}
  const bloomCounts: Record<string, number> = Object.fromEntries(BLOOM_LEVELS.map((l) => [l, 0]))
  let totalQuestions = 0
  let bnccMapped = 0
  let questionsNeedingImage = 0
  let imagesApproved = 0
  for (const row of rows) {
    total++
    byStatus[row.status] = (byStatus[row.status] ?? 0) + 1
    bySegment[row.segment] = (bySegment[row.segment] ?? 0) + 1
    const gradeLabel = `${row.grade_year}º ano`
    byGrade[gradeLabel] = (byGrade[gradeLabel] ?? 0) + 1
    bySubject[row.subject] = (bySubject[row.subject] ?? 0) + 1
    const payload = row.generation_payload as ExamGenerationResult
    for (const q of payload?.questions ?? []) {
      totalQuestions++
      if (q.bnccStatus === 'mapeado') bnccMapped++
      if (q.bloomLevel) bloomCounts[q.bloomLevel] = (bloomCounts[q.bloomLevel] ?? 0) + 1
      if (q.needsImage) questionsNeedingImage++
      if (isQuestionImageApproved(q)) imagesApproved++
    }
  }
  return {
    total,
    byStatus,
    bySegment: Object.fromEntries((Object.keys(bySegment) as Segment[]).map((s) => [SEGMENT_LABELS[s], bySegment[s]])),
    byGrade,
    bySubject,
    bloomCounts,
    totalQuestions,
    bnccMappedPct: totalQuestions ? Math.round((bnccMapped / totalQuestions) * 100) : 0,
    questionsNeedingImage,
    imagesApproved,
  }
}

const image = (extra: Record<string, unknown>) => ({ driveFileId: 'f', previewUrl: 'p', approved: false, ...extra })

// Variedade proposital: cada caminho da regra de imagem aprovada, campos
// ausentes, conteúdo sem questões e Bloom fora da lista padrão.
const exams: Array<{ status: string; segment: Segment; grade: number; subject: string; questions: unknown[] | null; archived?: boolean }> = [
  { status: 'aprovado', segment: 'anos-finais', grade: 7, subject: 'Matemática', questions: [
    { number: 1, bloomLevel: 'Aplicar', bnccStatus: 'mapeado', needsImage: true, image: image({ approved: true }) },
    { number: 2, bloomLevel: 'Lembrar', bnccStatus: 'nao_mapeado', needsImage: false, image: null },
    { number: 3, bloomLevel: 'Analisar', bnccStatus: 'mapeado' },
  ] },
  { status: 'corrigido', segment: 'ensino-medio', grade: 1, subject: 'Biologia', archived: true, questions: [
    { number: 1, source: 'enem_bank', bloomLevel: 'Compreender', bnccStatus: 'mapeado', enemBankRef: { questionId: 9, area: 'cn' }, image: image({ source: 'enem' }) },
    { number: 2, source: 'acervo', bloomLevel: 'Avaliar', bnccStatus: 'mapeado', acervoRef: { id: 3, original: { texto: 'x'.repeat(2000) } }, image: image({ source: 'importado', sourceUrl: 'https://acervo.example/api/v1/questoes/aleatoria?x=1' }) },
    { number: 3, source: 'acervo', bloomLevel: 'Criar', bnccStatus: 'nao_mapeado', acervoRef: { id: 4 }, image: image({ source: 'importado', sourceUrl: 'https://acervo.example/outra' }) },
    { number: 4, source: 'acervo', bloomLevel: 'Aplicar', bnccStatus: 'mapeado', image: image({ originalBankMedia: true }) },
    { number: 5, source: 'ia', bloomLevel: 'Aplicar', bnccStatus: 'mapeado', needsImage: true, image: image({ originalBankMedia: true }) },
    { number: 6, source: 'acervo', bloomLevel: 'Aplicar', bnccStatus: 'mapeado', acervoRef: { id: 5 }, image: image({ source: 'importado', sourceUrl: 'não é url' }) },
  ] },
  { status: 'rascunho', segment: 'anos-iniciais', grade: 4, subject: 'Língua Portuguesa', questions: [] },
  { status: 'rascunho', segment: 'anos-iniciais', grade: 4, subject: 'Língua Portuguesa', questions: null },
  { status: 'impresso', segment: 'anos-finais', grade: 7, subject: 'Matemática', questions: [
    { number: 1, bloomLevel: 'Sintetizar', bnccStatus: 'mapeado', needsImage: true },
    { number: 2, bloomLevel: '', bnccStatus: 'mapeado' },
  ] },
  { status: 'status_legado', segment: 'anos-finais', grade: 9, subject: 'História', questions: [{ number: 1, bloomLevel: 'Analisar' }] },
]

describe.skipIf(!pgliteInstalled())('painel inicial somado no banco (Postgres real)', { timeout: 60_000 }, () => {
  let pg: import('@electric-sql/pglite').PGlite

  beforeAll(async () => {
    const created = await createTestDb()
    pg = created.pg
    state.db = created.db
    await pg.exec(`insert into users (id, name, email, role) values (1, 'Coord', 'c@x', 'coordenacao')`)
    for (const [index, exam] of exams.entries()) {
      const payload = exam.questions === null ? { metadata: {} } : { metadata: {}, questions: exam.questions }
      await pg.query(`insert into generated_exams (id, created_by, segment, grade_year, academic_year, subject, question_count, objective_count, discursive_count, status, generation_payload, archived_at)
        values ($1, 1, $2, $3, 2026, $4, 0, 0, 0, $5, $6, $7)`, [index + 1, exam.segment, exam.grade, exam.subject, exam.status, JSON.stringify(payload), exam.archived ? new Date() : null])
    }
  })

  it('dá o mesmo resultado do cálculo anterior', async () => {
    const rows = await pg.query<Row>(`select status, segment, grade_year, subject, generation_payload from generated_exams order by id`)
    const expected = previousCalculation(rows.rows)
    // Sanidade do conjunto: cobre imagens aprovadas por cada caminho.
    expect(expected).toMatchObject({ total: 6, totalQuestions: 12, imagesApproved: 4, questionsNeedingImage: 3 })

    const { GET } = await import('./route')
    const response = await GET()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(expected)
  })
})
