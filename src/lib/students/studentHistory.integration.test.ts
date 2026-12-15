// Histórico do aluno e Arquivadas por tipo (Ciclo 5) contra Postgres real em
// memória (PGlite), com as migrations do projeto (0072 inclusive).
//
// Regras verificadas:
// - o histórico traz toda a vida escolar (prova, atividade impressa e
//   recuperação), ano a ano, sem Reforço ENEM, com falta, correção aberta e
//   avaliação arquivada; a média do ano usa só as provas;
// - arquivar um ano letivo não tira nada do histórico;
// - professor vê só o que é dele; coordenação vê tudo;
// - a aba Avaliações traz a nota oficial (TRI ou percentual) gravada;
// - Arquivadas lista cada tipo e não restaura prova de recuperação.

import { NextRequest } from 'next/server'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createTestDb, pgliteInstalled } from '@/test/pgliteDb'
import { totalGrade } from '@/lib/corrections/totalGrade'
import type { CorrectionAnswer } from '@/types/correction'
import type { StudentHistory } from './studentHistory'

const state: { db?: unknown; email?: string } = {}
vi.mock('@/db/client', () => ({ get db() { return state.db } }))
vi.mock('@/auth/auth', () => ({ auth: async () => (state.email ? { user: { email: state.email } } : null) }))
// O painel de Desempenho pede uma organização semântica à IA; fora do teste.
vi.mock('@/lib/ai/resultOrganizationDecision', () => ({ decideResultOrganization: async () => null }))

const COORD = { id: 1, email: 'c@x' }
const TEACHER = { id: 2, email: 'p@x' }
const ACTIVITY_OWNER = { id: 3, email: 'o@x' }
const STRANGER = { id: 4, email: 's@x' }

const question = (number: number) => ({ number, type: 'objetiva', statement: `Q${number}`, bnccStatus: 'mapeado', bnccCodes: ['EF07MA01'], bnccSummary: 'Habilidade', curriculumSnapshot: { unitTitle: 'Números' } })
const answer = (questionNumber: number, isCorrect: boolean | null) => ({
  questionNumber, type: 'objetiva', transcribedAnswer: 'A', correctLetter: 'A', isCorrect, aiSuggestedGrade: null, aiSuggestedFeedback: null, finalGrade: null, finalFeedback: null,
})
const answers = (correct: Array<boolean | null>) => correct.map((value, index) => answer(index + 1, value))
const percentual = (percent: number) => ({ method: 'percentual', percent, decimal: percent / 10, gradedQuestions: 4, objectiveTotal: 4, objectiveCorrect: 3, incompleteAnswers: 0 })
const triScore = { method: 'tri', tri: { score: 512, theta: 0.12, sem: 0.31, itemsUsed: 4, itemsTotal: 4, approximate: false }, noTriReason: null, percentual: { percent: 50, decimal: 5, gradedQuestions: 4, objectiveTotal: 4, objectiveCorrect: 2, incompleteAnswers: 0 } }

describe.skipIf(!pgliteInstalled())('histórico do aluno e Arquivadas por tipo (Postgres real)', { timeout: 60_000 }, () => {
  let pg: import('@electric-sql/pglite').PGlite
  let archive: typeof import('@/lib/exams/academicYearArchive')

  async function insertExam(id: number, values: { year: number; kind: string; status: string; bimester: number | null; createdBy?: number; assignedTo?: number | null; archived?: string; appliedAt?: string }) {
    const payload = { metadata: { questionCount: 4, objectiveCount: 4, discursiveCount: 0 }, questions: [1, 2, 3, 4].map(question) }
    await pg.query(`insert into generated_exams (id, created_by, segment, grade_year, academic_year, subject, bimester, question_count, objective_count, discursive_count, exam_kind, status, generation_payload, assigned_to, classroom_course_id, applied_at, archived_at, archive_reason)
      values ($1, $2, 'anos-finais', 7, $3, 'Matemática', $4, 4, 4, 0, $5, $6, $7, $8, 'C1', $9, $10, $11)`, [
      id, values.createdBy ?? TEACHER.id, values.year, values.bimester, values.kind, values.status, JSON.stringify(payload),
      values.assignedTo === undefined ? TEACHER.id : values.assignedTo, values.appliedAt ?? `${values.year}-0${values.bimester ?? 5}-10T12:00:00Z`,
      values.archived ? new Date(`${values.year}-12-01T12:00:00Z`) : null, values.archived ?? null,
    ])
  }

  async function insertCorrection(examId: number, studentId: string | null, name: string, values: { answers?: ReturnType<typeof answer>[]; status?: string; attendance?: string; score?: unknown; updatedAt?: string }) {
    await pg.query(`insert into exam_corrections (exam_id, classroom_student_id, student_name, answers, status, attendance_status, created_by, score_result, updated_at) values ($1, $2, $3, $4, $5, $6, 2, $7, $8)`, [
      examId, studentId, name, JSON.stringify(values.answers ?? []), values.status ?? 'revisado', values.attendance ?? 'presente',
      values.score === undefined ? null : JSON.stringify(values.score), values.updatedAt ?? '2026-11-01T12:00:00Z',
    ])
  }

  async function history(email: string, query: string): Promise<{ status: number; body: StudentHistory & { error?: string } }> {
    state.email = email
    const { GET } = await import('@/app/api/analytics/student-history/route')
    const response = await GET(new NextRequest(`http://test.local/api/analytics/student-history?${query}`))
    return { status: response.status, body: await response.json() }
  }

  const examIds = (body: StudentHistory) => body.years.flatMap((year) => year.entries.map((entry) => entry.examId)).sort((a, b) => a - b)
  const entry = (body: StudentHistory, examId: number) => body.years.flatMap((year) => year.entries).find((item) => item.examId === examId)!

  beforeAll(async () => {
    const created = await createTestDb()
    pg = created.pg
    state.db = created.db
    await pg.exec(`insert into users (id, name, email, role) values (1, 'Coord', 'c@x', 'coordenacao'), (2, 'Prof', 'p@x', 'professor'), (3, 'Dona', 'o@x', 'professor'), (4, 'Outro', 's@x', 'professor')`)

    // 2025: prova com nota TRI gravada.
    await insertExam(101, { year: 2025, kind: 'prova', status: 'corrigido', bimester: 4 })
    await insertCorrection(101, 'S1', 'Ana', { answers: answers([true, true, false, false]), score: triScore })
    // 2026: prova corrigida (percentual), com uma correção duplicada antiga e outro aluno.
    await insertExam(102, { year: 2026, kind: 'prova', status: 'corrigido', bimester: 1 })
    await insertCorrection(102, 'S1', 'Ana', { answers: answers([true, true, true, false]), score: percentual(75) })
    await insertCorrection(102, 'S1', 'Ana', { answers: answers([null, null, null, null]), status: 'pendente', updatedAt: '2026-12-01T12:00:00Z' })
    await insertCorrection(102, 'S2', 'Bruno', { answers: answers([true, true, true, true]), score: percentual(100) })
    // 2026: falta.
    await insertExam(103, { year: 2026, kind: 'prova', status: 'corrigido', bimester: 2 })
    await insertCorrection(103, 'S1', 'Ana', { status: 'pendente', attendance: 'ausente' })
    // 2026: atividade impressa de outra professora, sem bimestre e sem pontuação gravada.
    await insertExam(104, { year: 2026, kind: 'atividade', status: 'corrigido', bimester: null, createdBy: ACTIVITY_OWNER.id, assignedTo: ACTIVITY_OWNER.id, appliedAt: '2026-06-20T12:00:00Z' })
    await insertCorrection(104, 'S1', 'Ana', { answers: answers([true, false, false, false]) })
    // 2026: recuperação (dona: coordenação) do lote da turma C1 de Matemática.
    await insertExam(105, { year: 2026, kind: 'recuperacao', status: 'corrigido', bimester: 1, createdBy: COORD.id, assignedTo: COORD.id })
    await insertCorrection(105, 'S1', 'Ana', { answers: answers([true, true, true, true]), score: percentual(100) })
    const round = await pg.query<{ id: number }>(`insert into recovery_rounds (classroom_course_id, class_label, academic_year, segment, grade_year, subject, bimester, semester, status, created_by)
      values ('C1', '7º A', 2026, 'anos-finais', 7, 'Matemática', null, 1, 'impresso', 1) returning id`)
    await pg.query(`insert into recovery_students (round_id, classroom_student_id, student_name, status, exam_id, flagged_by) values ($1, 'S1', 'Ana', 'gerada', 105, 2)`, [round.rows[0]!.id])
    // 2026: Reforço ENEM (formativo) nunca entra.
    await insertExam(106, { year: 2026, kind: 'reforco_enem', status: 'corrigido', bimester: 1, assignedTo: TEACHER.id })
    await insertCorrection(106, 'S1', 'Ana', { answers: answers([true, true, true, true]), score: percentual(100) })
    // 2026: correção em andamento.
    await insertExam(107, { year: 2026, kind: 'prova', status: 'aplicado', bimester: 3 })
    await insertCorrection(107, 'S1', 'Ana', { answers: answers([true, null, null, null]), status: 'pendente' })
    // 2026: prova arquivada à mão antes de a correção ser revisada.
    await insertExam(108, { year: 2026, kind: 'prova', status: 'aplicado', bimester: 4, archived: 'manual' })
    await insertCorrection(108, 'S1', 'Ana', { answers: answers([null, null, null, null]), status: 'pendente' })
    // 2024: correção digitada sem vínculo com o Classroom (só pelo nome).
    await insertExam(109, { year: 2024, kind: 'prova', status: 'corrigido', bimester: 4 })
    await insertCorrection(109, null, 'Ana', { answers: answers([true, true, true, true]), score: percentual(100) })

    // Arquivadas: uma de cada tipo.
    await insertExam(110, { year: 2025, kind: 'atividade', status: 'aprovado', bimester: 2, createdBy: ACTIVITY_OWNER.id, assignedTo: ACTIVITY_OWNER.id, archived: 'manual' })
    await insertExam(111, { year: 2026, kind: 'recuperacao', status: 'impresso', bimester: 1, createdBy: COORD.id, assignedTo: COORD.id, archived: 'recuperacao_substituida' })
    await insertExam(112, { year: 2025, kind: 'reforco_enem', status: 'aprovado', bimester: 2, createdBy: ACTIVITY_OWNER.id, assignedTo: ACTIVITY_OWNER.id, archived: 'manual' })

    archive = await import('@/lib/exams/academicYearArchive')
  }, 60_000)

  it('a migration 0072 cria o índice por aluno', async () => {
    const indexes = await pg.query<{ indexname: string }>(`select indexname from pg_indexes where tablename = 'exam_corrections' and indexname = 'exam_corrections_classroom_student_idx'`)
    expect(indexes.rows).toHaveLength(1)
  })

  it('coordenação vê toda a vida escolar, ano a ano, sem Reforço ENEM', async () => {
    const { status, body } = await history(COORD.email, 'studentId=S1')
    expect(status).toBe(200)
    expect(body.studentName).toBe('Ana')
    expect(body.years.map((year) => year.academicYear)).toEqual([2026, 2025])
    expect(examIds(body)).toEqual([101, 102, 103, 104, 105, 107, 108])
    expect(body.assessments).toBe(7)

    const year2026 = body.years[0]!
    expect(year2026.byKind).toEqual({ prova: 4, atividade: 1, recuperacao: 1 })
    expect(year2026.absences).toBe(1)
    // Só a prova 102 tem nota em 2026: a atividade (2,5) e a recuperação (10) não entram na média.
    expect(year2026.provaGraded).toBe(1)
    expect(year2026.provaAverage).toBe(7.5)
    // Mais recente primeiro.
    expect(year2026.entries.map((item) => item.examId)).toEqual([104, 108, 107, 103, 105, 102])

    // A correção duplicada pendente não esconde a revisada.
    expect(entry(body, 102)).toMatchObject({ examKind: 'prova', outcome: 'corrigida', grade: 7.5, officialScore: { method: 'percentual', percent: 75, decimal: 7.5 }, archived: false, bimester: 1 })
    expect(entry(body, 101)).toMatchObject({ outcome: 'corrigida', grade: totalGrade(answers([true, true, false, false]) as CorrectionAnswer[]), officialScore: { method: 'tri', score: 512, approximate: false } })
    expect(entry(body, 103)).toMatchObject({ outcome: 'ausente', grade: null, officialScore: null })
    expect(entry(body, 104)).toMatchObject({ examKind: 'atividade', outcome: 'corrigida', grade: 2.5, officialScore: null, bimester: null })
    expect(entry(body, 105)).toMatchObject({ examKind: 'recuperacao', outcome: 'corrigida', grade: 10 })
    expect(entry(body, 107)).toMatchObject({ outcome: 'em_correcao', grade: null, archived: false })
    expect(entry(body, 108)).toMatchObject({ outcome: 'nao_corrigida', grade: null, archived: true })
  })

  it('arquivar os anos letivos não tira nada do histórico', async () => {
    const strip = (body: StudentHistory) => JSON.stringify(body.years.map((year) => ({ ...year, entries: year.entries.map(({ archived: _archived, ...rest }) => rest) })))
    const before = await history(COORD.email, 'studentId=S1')
    const teacherBefore = await history(TEACHER.email, 'studentId=S1')

    await pg.query(`insert into application_settings (key, value, updated_by) values ('current_academic_year', '2027', 1) on conflict (key) do update set value = excluded.value`)
    const plan2025 = await archive.archiveAcademicYear(2025, COORD.id)
    const plan2026 = await archive.archiveAcademicYear(2026, COORD.id)
    expect(plan2025.toArchive).toContain(101)
    // A 102 fica ativa: a correção duplicada pendente conta como correção em andamento.
    expect(plan2026.toArchive).toEqual(expect.arrayContaining([103, 104]))

    const after = await history(COORD.email, 'studentId=S1')
    expect(strip(after.body)).toBe(strip(before.body))
    expect(entry(after.body, 101).archived).toBe(true)
    expect(entry(after.body, 103).archived).toBe(true)
    // O professor continua vendo a recuperação da turma dele, mesmo com as provas arquivadas.
    expect(strip((await history(TEACHER.email, 'studentId=S1')).body)).toBe(strip(teacherBefore.body))
  })

  it('professor vê só as próprias avaliações', async () => {
    // A recuperação entra porque ele dá Matemática na turma C1 em 2026.
    expect(examIds((await history(TEACHER.email, 'studentId=S1')).body)).toEqual([101, 102, 103, 105, 107, 108])
    expect(examIds((await history(ACTIVITY_OWNER.email, 'studentId=S1')).body)).toEqual([104])
    const stranger = await history(STRANGER.email, 'studentId=S1')
    expect(stranger.status).toBe(200)
    expect(stranger.body.years).toEqual([])
  })

  it('sem ID do Classroom, procura pelo nome exato', async () => {
    const byName = await history(COORD.email, 'student=Ana')
    expect(examIds(byName.body)).toContain(109)
    expect(examIds((await history(COORD.email, 'studentId=S1')).body)).not.toContain(109)
    expect(examIds((await history(COORD.email, 'student=Bruno')).body)).toEqual([102])
  })

  it('pede o aluno e a sessão', async () => {
    expect((await history(COORD.email, '')).status).toBe(400)
    state.email = undefined
    const { GET } = await import('@/app/api/analytics/student-history/route')
    expect((await GET(new NextRequest('http://test.local/api/analytics/student-history?studentId=S1'))).status).toBe(401)
  })

  it('a aba Avaliações do relatório traz a nota oficial gravada', async () => {
    state.email = COORD.email
    const { GET } = await import('@/app/api/analytics/performance/route')
    const response = await GET(new NextRequest('http://test.local/api/analytics/performance?studentId=S1&s=a'))
    expect(response.status).toBe(200)
    const body = await response.json() as { cognitiveProfiles: Array<{ assessments: Array<{ examId: number; officialScore: unknown }> }> }
    const assessments = body.cognitiveProfiles[0]!.assessments
    expect(assessments.find((item) => item.examId === 101)?.officialScore).toEqual({ method: 'tri', score: 512, approximate: false })
    expect(assessments.find((item) => item.examId === 102)?.officialScore).toEqual({ method: 'percentual', percent: 75, decimal: 7.5 })
  })

  async function archivedList(email: string, kind: string) {
    state.email = email
    const { GET } = await import('@/app/api/exams/route')
    const response = await GET(new NextRequest(`http://test.local/api/exams?archived=true&examKind=${kind}`))
    const body = await response.json() as { exams: Array<{ id: number; examKind: string }> }
    return body.exams.map((exam) => exam.id)
  }

  async function restore(email: string, examId: number) {
    state.email = email
    const { DELETE } = await import('@/app/api/exams/[examId]/archive/route')
    const response = await DELETE(new NextRequest(`http://test.local/api/exams/${examId}/archive`, { method: 'DELETE' }), { params: Promise.resolve({ examId: String(examId) }) })
    return { status: response!.status, body: await response!.json() as { error?: string } }
  }

  it('Arquivadas lista cada tipo e não restaura prova de recuperação', async () => {
    expect(await archivedList(ACTIVITY_OWNER.email, 'atividade')).toContain(110)
    expect(await archivedList(ACTIVITY_OWNER.email, 'reforco_enem')).toEqual([112])
    expect(await archivedList(ACTIVITY_OWNER.email, 'prova')).toEqual([])
    expect(await archivedList(COORD.email, 'recuperacao')).toContain(111)
    expect(await archivedList(COORD.email, 'atividade')).not.toContain(111)

    const blocked = await restore(COORD.email, 111)
    expect(blocked.status).toBe(409)
    expect(blocked.body.error).toContain('só para consulta')
    const stillArchived = await pg.query<{ archived: boolean; reason: string }>(`select archived_at is not null as archived, archive_reason as reason from generated_exams where id = 111`)
    expect(stillArchived.rows[0]).toEqual({ archived: true, reason: 'recuperacao_substituida' })

    expect((await restore(ACTIVITY_OWNER.email, 110)).status).toBe(200)
    expect(await archivedList(ACTIVITY_OWNER.email, 'atividade')).not.toContain(110)
  })
})
