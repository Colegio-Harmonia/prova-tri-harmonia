// Encerramento do ano letivo pela Direção contra Postgres real em memória
// (PGlite).
//
// Regras verificadas aqui:
// - só a Direção (ativa) encerra e reabre; Coordenação e professor recebem 403;
// - encerrar arquiva o ano inteiro (inclusive o que ainda está em correção),
//   menos a recuperação de lote aberto, e grava o ano seguinte como vigente,
//   tudo junto: uma falha no meio não deixa o ano pela metade;
// - os RESULTADOS dos alunos ficam idênticos (correções, nota TRI, domínio,
//   Desempenho do ano encerrado, diagnóstico da recuperação);
// - reabrir devolve o ano vigente e só as provas do lote.

import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createTestDb, pgliteInstalled } from '@/test/pgliteDb'
import { closingBlockedReason, reopenBlockedReason } from './academicYearClosing'

const state: { db?: unknown; email?: string } = {}
vi.mock('@/db/client', () => ({ get db() { return state.db } }))
vi.mock('@/auth/auth', () => ({ auth: async () => (state.email ? { user: { email: state.email } } : null) }))
// O painel de Desempenho pede uma organização semântica à IA; fora do teste.
vi.mock('@/lib/ai/resultOrganizationDecision', () => ({ decideResultOrganization: async () => null }))

const COORD = { id: 1, role: 'coordenacao' }
const TEACHER = { id: 2, role: 'professor' }
const DIRECTOR_ID = 3
// Dia em que o botão foi construído: 2027 pode virar vigente, 2028 ainda não.
const TODAY = new Date('2026-12-15T15:00:00Z')

describe('quando dá para encerrar e reabrir', () => {
  it('encerra só o vigente, e só a partir de 1º de janeiro do próprio ano', () => {
    expect(closingBlockedReason(2026, 2026, TODAY)).toBeNull()
    expect(closingBlockedReason(2026, 2026, new Date('2027-01-20T12:00:00Z'))).toBeNull()
    expect(closingBlockedReason(2025, 2026, TODAY)).toContain('O vigente é 2026')
    expect(closingBlockedReason(2027, 2027, TODAY)).toBe('Só dá para encerrar 2027 a partir de 1º de janeiro de 2027.')
    expect(closingBlockedReason(2027, 2027, new Date('2027-12-10T12:00:00Z'))).toBeNull()
  })

  it('reabre só o ano anterior ao vigente gravado, enquanto ele ainda é aceito', () => {
    expect(reopenBlockedReason(2026, { year: 2027, configured: true }, TODAY)).toBeNull()
    expect(reopenBlockedReason(2026, { year: 2027, configured: true }, new Date('2027-11-01T12:00:00Z'))).toBeNull()
    expect(reopenBlockedReason(2026, { year: 2027, configured: false }, TODAY)).not.toBeNull()
    expect(reopenBlockedReason(2025, { year: 2027, configured: true }, TODAY)).not.toBeNull()
    expect(reopenBlockedReason(2026, { year: 2027, configured: true }, new Date('2029-02-01T12:00:00Z'))).toContain('muito para trás')
  })
})

const question = (number: number, code: string, unitTitle: string) => ({
  number, type: 'objetiva', statement: `Q${number}`, bnccStatus: 'mapeado', bnccCodes: [code], bnccSummary: `Habilidade ${code}`, curriculumSnapshot: { unitTitle },
})
const answer = (questionNumber: number, isCorrect: boolean) => ({
  questionNumber, type: 'objetiva', transcribedAnswer: 'A', correctLetter: 'A', isCorrect, aiSuggestedGrade: null, aiSuggestedFeedback: null, finalGrade: null, finalFeedback: null,
})
const triScore = { method: 'tri', tri: { score: 512, theta: 0.12, sem: 0.31, itemsUsed: 7, itemsTotal: 7, approximate: false }, noTriReason: null, percentual: { percent: 14.3, decimal: 1.43, gradedQuestions: 7, objectiveTotal: 7, objectiveCorrect: 1, incompleteAnswers: 0 } }

describe.skipIf(!pgliteInstalled())('encerramento do ano letivo (Postgres real)', { timeout: 60_000 }, () => {
  let pg: import('@electric-sql/pglite').PGlite
  let closing: typeof import('./academicYearClosing')
  let mastery: typeof import('@/lib/curriculum/masteryData')
  let recovery: typeof import('@/lib/recovery/recoveryService')
  let authorize: typeof import('@/lib/corrections/authorize')
  let route: typeof import('@/app/api/admin/academic-year-closing/route')
  let openRoundId = 0

  const chapters = [
    { rowIndex: 0, title: 'Números', content: null, bimester: 1, codes: ['EF07MA01'] },
    { rowIndex: 1, title: 'Geometria', content: null, bimester: 1, codes: [] },
  ]

  async function insertExam(id: number, values: { year: number; kind?: string; status: string; bimester?: number; archived?: boolean; reason?: string; assignedTo?: number }) {
    const payload = { metadata: { questionCount: 7, objectiveCount: 7, discursiveCount: 0 }, questions: [
      question(1, 'EF07MA01', 'Números'), question(2, 'EF07MA01', 'Números'), question(3, 'EF07MA01', 'Números'), question(4, 'EF07MA01', 'Números'),
      question(5, 'EF07MA09', 'Geometria'), question(6, 'EF07MA09', 'Geometria'), question(7, 'EF07MA09', 'Geometria'),
    ] }
    await pg.query(`insert into generated_exams (id, created_by, segment, grade_year, academic_year, subject, bimester, question_count, objective_count, discursive_count, exam_kind, status, generation_payload, assigned_to, classroom_course_id, archived_at, archive_reason, scoring_method)
      values ($1, 2, 'anos-finais', 7, $2, 'Matemática', $3, 7, 7, 0, $4, $5, $6, $7, 'C1', $8, $9, 'tri')`, [
      id, values.year, values.bimester ?? 1, values.kind ?? 'prova', values.status, JSON.stringify(payload), values.assignedTo ?? 2,
      values.archived ? new Date('2026-06-01T12:00:00Z') : null, values.reason ?? null,
    ])
  }

  async function insertCorrection(examId: number, studentId: string, name: string, answers: ReturnType<typeof answer>[], status: string, attendance = 'presente', scoreResult: unknown = null) {
    await pg.query(`insert into exam_corrections (exam_id, classroom_student_id, student_name, answers, status, attendance_status, created_by, score_result) values ($1, $2, $3, $4, $5, $6, 2, $7)`,
      [examId, studentId, name, JSON.stringify(answers), status, attendance, scoreResult === null ? null : JSON.stringify(scoreResult)])
  }

  async function insertRound(courseId: string, classLabel: string, archived: boolean) {
    const round = await pg.query<{ id: number }>(`insert into recovery_rounds (classroom_course_id, class_label, academic_year, segment, grade_year, subject, bimester, semester, status, created_by, archived_at)
      values ($1, $2, 2026, 'anos-finais', 7, 'Matemática', null, 1, 'impresso', 1, $3) returning id`, [courseId, classLabel, archived ? new Date('2026-12-01T12:00:00Z') : null])
    return round.rows[0]!.id
  }

  /** Tudo que é resultado de aluno, numa forma comparável byte a byte. */
  async function resultsSnapshot() {
    const corrections = await pg.query(`select id, exam_id, classroom_student_id, student_name, answers, status, attendance_status, score_result, updated_at, grade_returned_at from exam_corrections order by id`)
    return JSON.stringify(corrections.rows)
  }

  async function examState() {
    const rows = await pg.query<{ id: number; archived: boolean; archive_reason: string | null; archived_by: number | null }>(
      `select id, archived_at is not null as archived, archive_reason, archived_by from generated_exams order by id`)
    return Object.fromEntries(rows.rows.map((row) => [row.id, { archived: row.archived, reason: row.archive_reason, by: row.archived_by }]))
  }

  async function currentYearSetting() {
    const rows = await pg.query<{ value: string }>(`select value from application_settings where key = 'current_academic_year'`)
    return rows.rows[0]?.value ?? null
  }

  async function studentEvidence(studentId: string) {
    const params = new URLSearchParams({ studentId })
    const { evidence } = await mastery.loadEvidence(mastery.evidenceConditions(COORD, params))
    return evidence.map((item) => `${item.academicYear}:${item.bimester}:${item.examId}:${item.questionNumber}:${item.code}:${item.earnedPoints}/${item.possiblePoints}`).sort()
  }

  async function performance2026() {
    state.email = 'c@x'
    const { GET } = await import('@/app/api/analytics/performance/route')
    const response = await GET(new NextRequest('http://test.local/api/analytics/performance?academicYear=2026'))
    return { status: response.status, body: await response.json() }
  }

  async function diagnosis() {
    const round = await recovery.getRound(openRoundId, COORD)
    const result = await recovery.diagnoseStudents(round, COORD, chapters)
    return JSON.stringify([...result.entries()].sort(([a], [b]) => a.localeCompare(b)))
  }

  async function as(email: string | undefined, request: () => Promise<Response>) {
    state.email = email
    const response = await request()
    return { status: response.status, body: await response.json() }
  }

  const getState = () => route.GET()
  const post = (body: object) => route.POST(new NextRequest('http://test.local/api/admin/academic-year-closing', {
    method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' },
  }))

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(TODAY)
    const created = await createTestDb()
    pg = created.pg
    state.db = created.db
    await pg.exec(`insert into users (id, name, email, role, active) values
      (1, 'Coord', 'c@x', 'coordenacao', true), (2, 'Prof', 'p@x', 'professor', true),
      (3, 'Diretora', 'd@x', 'direcao', true), (4, 'Ex-diretor', 'x@x', 'direcao', false)`)

    // 2026 — corrigida, com nota TRI: arquiva.
    await insertExam(10, { year: 2026, status: 'corrigido', bimester: 1 })
    await insertCorrection(10, 'S1', 'Ana', [answer(1, true), answer(2, false), answer(3, false), answer(4, false), answer(5, false), answer(6, false), answer(7, false)], 'revisado', 'presente', triScore)
    await insertCorrection(10, 'S2', 'Bruno', [1, 2, 3, 4, 5, 6, 7].map((n) => answer(n, true)), 'revisado')
    // 2026 — ainda em correção: no encerramento, arquiva também.
    await insertExam(11, { year: 2026, status: 'aplicado', bimester: 3 })
    await insertCorrection(11, 'S1', 'Ana', [answer(1, true)], 'pendente')
    // 2026 — rascunho e atividade: arquivam.
    await insertExam(12, { year: 2026, status: 'rascunho', bimester: 4 })
    await insertExam(17, { year: 2026, kind: 'atividade', status: 'aprovado', bimester: 4 })
    // 2026 — arquivada à mão antes: continua arquivada, inclusive depois de reabrir.
    await insertExam(13, { year: 2026, status: 'corrigido', bimester: 4, archived: true, reason: 'manual' })
    // 2025 e 2027: nunca tocadas.
    await insertExam(14, { year: 2025, status: 'corrigido', bimester: 1 })
    await insertCorrection(14, 'S1', 'Ana', [1, 2, 3, 4, 5, 6, 7].map((n) => answer(n, n % 2 === 0)), 'revisado', 'presente', triScore)
    await insertExam(15, { year: 2027, status: 'rascunho', bimester: 1 })
    // 2026 — recuperação de lote ainda aberto (de outro dono): fica ativa.
    await insertExam(16, { year: 2026, kind: 'recuperacao', status: 'impresso', bimester: 1, assignedTo: 1 })
    openRoundId = await insertRound('C1', '7º A', false)
    await pg.query(`insert into recovery_students (round_id, classroom_student_id, student_name, status, exam_id, flagged_by) values ($1, 'S1', 'Ana', 'gerada', 16, 2)`, [openRoundId])
    // 2026 — recuperação de lote já arquivado: arquiva.
    await insertExam(19, { year: 2026, kind: 'recuperacao', status: 'corrigido', bimester: 1, assignedTo: 1 })
    const closedRoundId = await insertRound('C2', '7º B', true)
    await pg.query(`insert into recovery_students (round_id, classroom_student_id, student_name, status, exam_id, flagged_by) values ($1, 'S2', 'Bruno', 'gerada', 19, 2)`, [closedRoundId])
    // Um planejamento de 2027 já cadastrado.
    await pg.query(`insert into curriculum_plans (academic_year, segment, grade_year, subject, bimester, created_by) values (2027, 'anos-finais', 7, 'Matemática', 1, 1)`)

    closing = await import('./academicYearClosing')
    mastery = await import('@/lib/curriculum/masteryData')
    recovery = await import('@/lib/recovery/recoveryService')
    authorize = await import('@/lib/corrections/authorize')
    route = await import('@/app/api/admin/academic-year-closing/route')
  }, 60_000)

  afterAll(() => { vi.useRealTimers() })

  it('a prévia mostra o que vai acontecer, sem gravar nada', async () => {
    const before = await examState()
    const preview = await closing.academicYearClosingState()
    expect(preview).toEqual({
      currentAcademicYear: 2026,
      configured: false,
      closing: {
        academicYear: 2026,
        nextAcademicYear: 2027,
        blockedReason: null,
        toArchive: 5,
        byKind: { prova: 3, atividade: 1, recuperacao: 1 },
        alreadyArchived: 1,
        inCorrection: { exams: 1, pendingCorrections: 1 },
        activeRecovery: { exams: 1, rounds: 1, roundsByStatus: { impresso: 1 } },
        preservedResults: { corrections: 3, reviewed: 2 },
        nextYearPlans: 1,
        confirmationText: 'ENCERRAR 2026',
      },
      reopen: null,
      recovery: null,
    })
    expect(await examState()).toEqual(before)
    expect(await currentYearSetting()).toBeNull()
  })

  it('só a Direção ativa usa a API, e com a confirmação digitada', async () => {
    const before = await examState()
    expect((await as(undefined, getState)).status).toBe(401)
    for (const email of ['p@x', 'c@x', 'x@x']) {
      expect((await as(email, getState)).status).toBe(403)
      expect((await as(email, () => post({ action: 'encerrar', academicYear: 2026, confirmation: 'ENCERRAR 2026' }))).status).toBe(403)
      expect((await as(email, () => post({ action: 'reabrir', academicYear: 2026 }))).status).toBe(403)
    }
    const direction = await as('d@x', getState)
    expect(direction.status).toBe(200)
    expect(direction.body.closing.confirmationText).toBe('ENCERRAR 2026')
    expect((await as('d@x', () => post({ action: 'encerrar', academicYear: 2026, confirmation: 'ENCERRAR' }))).status).toBe(400)
    expect((await as('d@x', () => post({ action: 'encerrar', academicYear: 2026 }))).status).toBe(400)
    // Encerrar um ano que não é o vigente é recusado.
    expect((await as('d@x', () => post({ action: 'encerrar', academicYear: 2025, confirmation: 'ENCERRAR 2025' }))).status).toBe(409)
    expect(await examState()).toEqual(before)
    expect(await currentYearSetting()).toBeNull()
  })

  it('uma falha no meio não deixa o ano pela metade', async () => {
    const before = await examState()
    // O último passo (a auditoria) falha dentro do banco.
    await pg.exec(`create function fail_closing() returns trigger language plpgsql as $$ begin raise exception 'falha simulada'; end $$;
      create trigger fail_closing before insert on administrative_audit for each row when (new.action = 'academic_year_closed') execute function fail_closing();`)
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const response = await as('d@x', () => post({ action: 'encerrar', academicYear: 2026, confirmation: 'ENCERRAR 2026' }))
      expect(response).toEqual({ status: 500, body: { error: 'Não foi possível concluir. Nada foi alterado.' } })
    } finally {
      quiet.mockRestore()
      await pg.exec(`drop trigger fail_closing on administrative_audit; drop function fail_closing();`)
    }
    expect(await examState()).toEqual(before)
    expect(await currentYearSetting()).toBeNull()
  })

  it('encerra 2026: arquiva o ano, grava 2027 e os resultados ficam idênticos', async () => {
    const results = await resultsSnapshot()
    const evidenceAna = await studentEvidence('S1')
    const evidenceBruno = await studentEvidence('S2')
    const performance = await performance2026()
    const recoveryDiagnosis = await diagnosis()
    expect(performance.status).toBe(200)
    expect(recoveryDiagnosis).toContain('EF07MA01')

    const response = await as('d@x', () => post({ action: 'encerrar', academicYear: 2026, confirmation: 'encerrar 2026' }))
    expect(response).toEqual({ status: 200, body: { ok: true, result: { academicYear: 2026, currentAcademicYear: 2027, archived: 5, keptActiveRecovery: 1 } } })

    const after = await examState()
    for (const id of [10, 11, 12, 17, 19]) expect(after[id]).toEqual({ archived: true, reason: 'encerramento_ano_letivo', by: DIRECTOR_ID })
    expect(after[16]).toEqual({ archived: false, reason: null, by: null })
    expect(after[13]).toEqual({ archived: true, reason: 'manual', by: null })
    expect(after[14]).toEqual({ archived: false, reason: null, by: null })
    expect(after[15]).toEqual({ archived: false, reason: null, by: null })
    expect(await currentYearSetting()).toBe('2027')

    // Resultado é permanente: nada mudou em exam_corrections, nem a nota TRI.
    expect(await resultsSnapshot()).toBe(results)
    expect(await studentEvidence('S1')).toEqual(evidenceAna)
    expect(await studentEvidence('S2')).toEqual(evidenceBruno)
    expect(await performance2026()).toEqual(performance)
    expect(await diagnosis()).toBe(recoveryDiagnosis)
    // O professor continua corrigindo a recuperação que ficou aberta.
    expect((await authorize.listAssignedRecoveryCorrections(TEACHER.id)).map((row) => row.examId)).toEqual([16])

    const audit = await pg.query<{ actor_id: number; previous_value: unknown; next_value: { academicYear: number; currentAcademicYear: number; archivedExamIds: number[]; archivedInCorrection: number[]; keptActiveRecovery: number[] } }>(
      `select actor_id, previous_value, next_value from administrative_audit where action = 'academic_year_closed'`)
    expect(audit.rows).toHaveLength(1)
    const [row] = audit.rows
    expect(row!.actor_id).toBe(DIRECTOR_ID)
    expect(row!.previous_value).toEqual({ currentAcademicYear: 2026, configured: false })
    expect(row!.next_value).toMatchObject({ academicYear: 2026, currentAcademicYear: 2027, archivedInCorrection: [11], keptActiveRecovery: [16] })
    expect(row!.next_value.archivedExamIds.sort()).toEqual([10, 11, 12, 17, 19])
  })

  it('depois de encerrar, 2027 ainda não pode ser encerrado e 2026 pode ser reaberto', async () => {
    const before = await examState()
    const current = await as('d@x', getState)
    expect(current.body).toMatchObject({
      currentAcademicYear: 2027,
      configured: true,
      closing: { academicYear: 2027, blockedReason: 'Só dá para encerrar 2027 a partir de 1º de janeiro de 2027.' },
      reopen: { academicYear: 2026, closedBy: 'Diretora', blockedReason: null },
    })
    expect((await as('d@x', () => post({ action: 'encerrar', academicYear: 2027, confirmation: 'ENCERRAR 2027' }))).status).toBe(409)
    expect((await as('d@x', () => post({ action: 'encerrar', academicYear: 2026, confirmation: 'ENCERRAR 2026' }))).status).toBe(409)
    expect((await as('d@x', () => post({ action: 'reabrir', academicYear: 2025 }))).status).toBe(409)
    expect(await examState()).toEqual(before)
    expect(await currentYearSetting()).toBe('2027')
  })

  it('reabrir 2026 devolve o ano vigente e só as provas do lote', async () => {
    const results = await resultsSnapshot()
    const response = await as('d@x', () => post({ action: 'reabrir', academicYear: 2026 }))
    expect(response).toEqual({ status: 200, body: { ok: true, result: { academicYear: 2026, currentAcademicYear: 2026, restored: 5 } } })

    const after = await examState()
    for (const id of [10, 11, 12, 16, 17, 19]) expect(after[id]).toEqual({ archived: false, reason: null, by: null })
    expect(after[13]).toEqual({ archived: true, reason: 'manual', by: null })
    expect(await currentYearSetting()).toBe('2026')
    expect(await resultsSnapshot()).toBe(results)

    const audit = await pg.query<{ actor_id: number; next_value: { restoredExamIds: number[] } }>(`select actor_id, next_value from administrative_audit where action = 'academic_year_reopened'`)
    expect(audit.rows).toHaveLength(1)
    expect(audit.rows[0]!.next_value.restoredExamIds.sort()).toEqual([10, 11, 12, 17, 19])

    // De volta ao começo: 2026 pode ser encerrado de novo e não há o que reabrir.
    const again = await as('d@x', getState)
    expect(again.body).toMatchObject({ currentAcademicYear: 2026, closing: { academicYear: 2026, blockedReason: null, toArchive: 5 }, reopen: null })
  })
})
