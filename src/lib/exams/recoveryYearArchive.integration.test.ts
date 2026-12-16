// Arquivar a recuperação de um ano encerrado, contra Postgres real em memória
// (PGlite).
//
// Regras verificadas aqui:
// - só a Direção (ativa) arquiva e desarquiva, e só de um ano já encerrado;
// - arquiva de uma vez os lotes do ano e as provas ativas deles; lote com prova
//   sendo gerada ou aprovação em andamento bloqueia;
// - os RESULTADOS ficam idênticos, e o Hub continua lendo as notas;
// - desarquivar desfaz só o que o botão arquivou;
// - reabrir o ano não mexe na recuperação arquivada.

import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createTestDb, pgliteInstalled } from '@/test/pgliteDb'
import { recoveryArchiveConfirmationText, sameConfirmation } from './recoveryConfirmation'
import { recoveryArchiveBlockedReason } from './recoveryYearArchive'

const state: { db?: unknown; email?: string } = {}
vi.mock('@/db/client', () => ({ get db() { return state.db } }))
vi.mock('@/auth/auth', () => ({ auth: async () => (state.email ? { user: { email: state.email } } : null) }))

const TEACHER_ID = 2
const DIRECTOR_ID = 3
const TODAY = new Date('2026-12-16T15:00:00Z')

describe('regras do botão', () => {
  it('só ano já encerrado, e sem lote ocupado', () => {
    expect(recoveryArchiveBlockedReason(2026, 2027, 0)).toBeNull()
    expect(recoveryArchiveBlockedReason(2025, 2027, 0)).toBeNull()
    expect(recoveryArchiveBlockedReason(2026, 2026, 0)).toContain('O ano vigente é 2026')
    expect(recoveryArchiveBlockedReason(2027, 2026, 0)).toContain('O ano vigente é 2026')
    expect(recoveryArchiveBlockedReason(2026, 2027, 1)).toBe('1 lote ainda tem prova sendo gerada ou aprovação em andamento. Espere terminar e tente de novo.')
    expect(recoveryArchiveBlockedReason(2026, 2027, 3)).toContain('3 lotes ainda têm')
  })

  it('a confirmação aceita sem acento, minúscula e espaço extra, e nada além disso', () => {
    const expected = recoveryArchiveConfirmationText(2026)
    expect(expected).toBe('ARQUIVAR RECUPERAÇÃO 2026')
    expect(sameConfirmation('arquivar recuperacao 2026', expected)).toBe(true)
    expect(sameConfirmation('  Arquivar   Recuperação 2026 ', expected)).toBe(true)
    expect(sameConfirmation('ARQUIVAR RECUPERAÇÃO 2025', expected)).toBe(false)
    expect(sameConfirmation('ARQUIVAR 2026', expected)).toBe(false)
    expect(sameConfirmation('', expected)).toBe(false)
  })
})

describe.skipIf(!pgliteInstalled())('arquivar a recuperação do ano (Postgres real)', { timeout: 60_000 }, () => {
  let pg: import('@electric-sql/pglite').PGlite
  let closing: typeof import('./academicYearClosing')
  let recovery: typeof import('@/lib/recovery/recoveryService')
  let recoveryRead: typeof import('@/lib/recovery/recoveryRead')
  let authorize: typeof import('@/lib/corrections/authorize')
  let route: typeof import('@/app/api/admin/academic-year-closing/route')
  const rounds = { printed: 0, open: 0, archivedBefore: 0, older: 0 }

  async function insertExam(id: number, values: { year: number; kind?: string; status: string; archivedReason?: string }) {
    const payload = { metadata: { questionCount: 1, objectiveCount: 1, discursiveCount: 0 }, questions: [{ number: 1, type: 'objetiva', statement: 'Q1', bnccStatus: 'mapeado', bnccCodes: ['EF07MA01'], bnccSummary: 'H' }] }
    await pg.query(`insert into generated_exams (id, created_by, segment, grade_year, academic_year, subject, bimester, question_count, objective_count, discursive_count, exam_kind, status, generation_payload, assigned_to, classroom_course_id, archived_at, archive_reason)
      values ($1, 1, 'anos-finais', 7, $2, 'Matemática', 3, 1, 1, 0, $3, $4, $5, 2, 'C1', $6, $7)`, [
      id, values.year, values.kind ?? 'recuperacao', values.status, JSON.stringify(payload),
      values.archivedReason ? new Date('2026-11-01T12:00:00Z') : null, values.archivedReason ?? null,
    ])
  }

  async function insertCorrection(examId: number, studentId: string, status: string, attendance = 'presente') {
    const answers = [{ questionNumber: 1, type: 'objetiva', transcribedAnswer: 'A', correctLetter: 'A', isCorrect: true, finalGrade: null }]
    await pg.query(`insert into exam_corrections (exam_id, classroom_student_id, student_name, answers, status, attendance_status, created_by) values ($1, $2, $2, $3, $4, $5, 2)`,
      [examId, studentId, JSON.stringify(answers), status, attendance])
  }

  async function insertRound(year: number, courseId: string, status: string, archived = false) {
    const round = await pg.query<{ id: number }>(`insert into recovery_rounds (classroom_course_id, class_label, academic_year, segment, grade_year, subject, bimester, semester, status, created_by, archived_at)
      values ($1, $1, $2, 'anos-finais', 7, 'Matemática', null, 2, $3, 2, $4) returning id`, [courseId, year, status, archived ? new Date('2026-12-01T12:00:00Z') : null])
    return round.rows[0]!.id
  }

  async function insertStudent(roundId: number, studentId: string, status: string, examId: number | null, jobId: number | null = null) {
    await pg.query(`insert into recovery_students (round_id, classroom_student_id, student_name, status, exam_id, job_id, flagged_by) values ($1, $2, $2, $3, $4, $5, 2)`,
      [roundId, studentId, status, examId, jobId])
  }

  async function resultsSnapshot() {
    const rows = await pg.query(`select * from exam_corrections order by id`)
    return JSON.stringify(rows.rows)
  }

  async function examState() {
    const rows = await pg.query<{ id: number; archived: boolean; archive_reason: string | null; archived_by: number | null }>(
      `select id, archived_at is not null as archived, archive_reason, archived_by from generated_exams order by id`)
    return Object.fromEntries(rows.rows.map((row) => [row.id, { archived: row.archived, reason: row.archive_reason, by: row.archived_by }]))
  }

  async function roundState() {
    const rows = await pg.query<{ id: number; archived_at: Date | null }>(`select id, archived_at from recovery_rounds order by id`)
    return Object.fromEntries(rows.rows.map((row) => [row.id, row.archived_at ? row.archived_at.toISOString() : null]))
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
  const archive2026 = () => post({ action: 'arquivar_recuperacao', academicYear: 2026, confirmation: 'arquivar recuperacao 2026' })

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(TODAY)
    const created = await createTestDb()
    pg = created.pg
    state.db = created.db
    await pg.exec(`insert into users (id, name, email, role, active) values
      (1, 'Coord', 'c@x', 'coordenacao', true), (2, 'Prof', 'p@x', 'professor', true),
      (3, 'Diretora', 'd@x', 'direcao', true), (4, 'Ex-diretor', 'x@x', 'direcao', false)`)
    // 2026 já foi encerrado pela Direção: 2027 é o vigente.
    await pg.exec(`insert into application_settings (key, value, updated_by) values ('current_academic_year', '2027', 3)`)
    await pg.query(`insert into administrative_audit (action, actor_id, previous_value, next_value) values ('academic_year_closed', 3, $1, $2)`,
      [JSON.stringify({ currentAcademicYear: 2026, configured: false }), JSON.stringify({ academicYear: 2026, currentAcademicYear: 2027, archivedExamIds: [10] })])
    await insertExam(10, { year: 2026, kind: 'prova', status: 'corrigido', archivedReason: 'encerramento_ano_letivo' })

    // Lote impresso de 2026: uma prova corrigida, uma com correção pendente e
    // uma já trocada (arquivada antes, com motivo próprio).
    rounds.printed = await insertRound(2026, 'C1', 'impresso')
    await insertExam(20, { year: 2026, status: 'corrigido' })
    await insertCorrection(20, 'S1', 'revisado')
    await insertExam(21, { year: 2026, status: 'aplicado' })
    await insertCorrection(21, 'S2', 'pendente')
    await insertCorrection(21, 'S3', 'pendente', 'ausente')
    await insertExam(25, { year: 2026, status: 'rascunho', archivedReason: 'recuperacao_substituida' })
    await insertStudent(rounds.printed, 'S1', 'gerada', 20)
    await insertStudent(rounds.printed, 'S2', 'gerada', 21)
    await insertStudent(rounds.printed, 'S4', 'removido', 25)
    // Lote aberto de 2026, sem prova ainda.
    rounds.open = await insertRound(2026, 'C2', 'aberto')
    await insertStudent(rounds.open, 'S5', 'planejado', null)
    // Lote de 2026 arquivado antes, à mão: continua como está.
    rounds.archivedBefore = await insertRound(2026, 'C3', 'aberto', true)
    // 2025: nunca tocado.
    rounds.older = await insertRound(2025, 'C4', 'impresso')
    await insertExam(24, { year: 2025, status: 'corrigido' })
    await insertCorrection(24, 'S1', 'revisado')
    await insertStudent(rounds.older, 'S1', 'gerada', 24)

    closing = await import('./academicYearClosing')
    recovery = await import('@/lib/recovery/recoveryService')
    recoveryRead = await import('@/lib/recovery/recoveryRead')
    authorize = await import('@/lib/corrections/authorize')
    route = await import('@/app/api/admin/academic-year-closing/route')
  }, 60_000)

  afterAll(() => { vi.useRealTimers() })

  it('a prévia mostra o que vai sair da visão ativa, sem gravar nada', async () => {
    const before = [await examState(), await roundState()]
    const current = await closing.academicYearClosingState()
    expect(current.recovery).toEqual({
      academicYear: 2026,
      blockedReason: null,
      rounds: 2,
      roundsByStatus: { impresso: 1, aberto: 1 },
      exams: 2,
      pendingCorrections: 1,
      preservedResults: { corrections: 3, reviewed: 1 },
      confirmationText: 'ARQUIVAR RECUPERAÇÃO 2026',
      archived: null,
    })
    expect([await examState(), await roundState()]).toEqual(before)
  })

  it('só a Direção ativa arquiva, com a confirmação certa, e só ano encerrado', async () => {
    const before = [await examState(), await roundState()]
    expect((await as(undefined, archive2026)).status).toBe(401)
    for (const email of ['p@x', 'c@x', 'x@x']) {
      expect((await as(email, archive2026)).status).toBe(403)
      expect((await as(email, () => post({ action: 'desarquivar_recuperacao', academicYear: 2026 }))).status).toBe(403)
    }
    expect((await as('d@x', () => post({ action: 'arquivar_recuperacao', academicYear: 2026, confirmation: 'ARQUIVAR 2026' }))).status).toBe(400)
    expect((await as('d@x', () => post({ action: 'arquivar_recuperacao', academicYear: 2026 }))).status).toBe(400)
    expect((await as('d@x', () => post({ action: 'arquivar_recuperacao', academicYear: 2027, confirmation: 'ARQUIVAR RECUPERAÇÃO 2027' }))).status).toBe(409)
    // Nada foi arquivado por este botão ainda: não há o que desarquivar.
    expect((await as('d@x', () => post({ action: 'desarquivar_recuperacao', academicYear: 2026 }))).status).toBe(409)
    expect([await examState(), await roundState()]).toEqual(before)
  })

  it('lote com prova sendo gerada ou aprovação em andamento bloqueia', async () => {
    const before = [await examState(), await roundState()]
    const job = await pg.query<{ id: number }>(`insert into generation_jobs (job_type, payload, status, requested_by) values ('gerar_prova', '{}', 'gerando', 2) returning id`)
    const jobId = job.rows[0]!.id
    await pg.query(`update recovery_students set job_id = $1, status = 'gerando' where round_id = $2`, [jobId, rounds.open])
    const blocked = await as('d@x', archive2026)
    expect(blocked).toEqual({ status: 409, body: { error: '1 lote ainda tem prova sendo gerada ou aprovação em andamento. Espere terminar e tente de novo.' } })
    expect((await closing.academicYearClosingState()).recovery?.blockedReason).toContain('1 lote')

    // Trabalho que deu erro não bloqueia; aprovação pendente bloqueia.
    await pg.query(`update generation_jobs set status = 'erro' where id = $1`, [jobId])
    await pg.query(`update recovery_rounds set approval_job = $1 where id = $2`, [JSON.stringify({ id: 'a', requestedBy: 1, attempts: 0, runAt: TODAY.toISOString(), state: 'pendente' }), rounds.printed])
    expect((await as('d@x', archive2026)).status).toBe(409)
    await pg.query(`update recovery_rounds set approval_job = $1 where id = $2`, [JSON.stringify({ id: 'a', requestedBy: 1, attempts: 2, runAt: TODAY.toISOString(), state: 'erro' }), rounds.printed])
    expect((await closing.academicYearClosingState()).recovery?.blockedReason).toBeNull()
    expect([await examState(), await roundState()]).toEqual(before)
  })

  it('uma falha no meio não arquiva nada', async () => {
    const before = [await examState(), await roundState()]
    await pg.exec(`create function fail_recovery() returns trigger language plpgsql as $$ begin raise exception 'falha simulada'; end $$;
      create trigger fail_recovery before insert on administrative_audit for each row when (new.action = 'recovery_year_archived') execute function fail_recovery();`)
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await as('d@x', archive2026)).toEqual({ status: 500, body: { error: 'Não foi possível concluir. Nada foi alterado.' } })
    } finally {
      quiet.mockRestore()
      await pg.exec(`drop trigger fail_recovery on administrative_audit; drop function fail_recovery();`)
    }
    expect([await examState(), await roundState()]).toEqual(before)
  })

  it('arquiva os lotes e as provas de 2026; os resultados e o Hub ficam iguais', async () => {
    const results = await resultsSnapshot()
    const hub = JSON.stringify(await recoveryRead.readRecoveryRounds(2026))
    const roundsBefore = await roundState()
    expect((await authorize.listAssignedRecoveryCorrections(TEACHER_ID)).map((row) => row.examId).sort()).toEqual([20, 21, 24])

    const response = await as('d@x', archive2026)
    expect(response).toEqual({ status: 200, body: { ok: true, result: { academicYear: 2026, rounds: 2, exams: 2 } } })

    const exams = await examState()
    for (const id of [20, 21]) expect(exams[id]).toEqual({ archived: true, reason: 'encerramento_recuperacao', by: DIRECTOR_ID })
    expect(exams[25]).toEqual({ archived: true, reason: 'recuperacao_substituida', by: null })
    expect(exams[24]).toEqual({ archived: false, reason: null, by: null })
    expect(exams[10]).toEqual({ archived: true, reason: 'encerramento_ano_letivo', by: null })
    const after = await roundState()
    expect(after[rounds.printed]).not.toBeNull()
    expect(after[rounds.open]).not.toBeNull()
    expect(after[rounds.archivedBefore]).toBe(roundsBefore[rounds.archivedBefore])
    expect(after[rounds.older]).toBeNull()

    // Resultado é permanente; o Hub continua lendo as mesmas notas.
    expect(await resultsSnapshot()).toBe(results)
    expect(JSON.stringify(await recoveryRead.readRecoveryRounds(2026))).toBe(hub)
    // Sai da visão ativa: Recuperação e correção pendente do professor.
    expect((await recovery.listRounds({ id: 1, role: 'coordenacao' })).map((round) => round.id)).toEqual([rounds.older])
    expect((await authorize.listAssignedRecoveryCorrections(TEACHER_ID)).map((row) => row.examId)).toEqual([24])

    const audit = await pg.query<{ actor_id: number; next_value: Record<string, unknown> }>(`select actor_id, next_value from administrative_audit where action = 'recovery_year_archived'`)
    expect(audit.rows).toHaveLength(1)
    expect(audit.rows[0]!.actor_id).toBe(DIRECTOR_ID)
    expect(audit.rows[0]!.next_value).toEqual({
      academicYear: 2026,
      archivedRoundIds: [rounds.printed, rounds.open].sort((a, b) => a - b),
      archivedExamIds: [20, 21],
      roundsByStatus: { impresso: 1, aberto: 1 },
      pendingCorrections: 1,
      preservedResults: { corrections: 3, reviewed: 1 },
    })

    const current = await as('d@x', getState)
    expect(current.body.recovery).toMatchObject({ rounds: 0, exams: 0, archived: { archivedBy: 'Diretora', rounds: 2, exams: 2 } })
    // Nada mais a arquivar.
    expect((await as('d@x', archive2026)).status).toBe(409)
  })

  it('desarquivar devolve só o que o botão arquivou', async () => {
    const results = await resultsSnapshot()
    const roundsBefore = await roundState()
    expect(await as('d@x', () => post({ action: 'desarquivar_recuperacao', academicYear: 2026 })))
      .toEqual({ status: 200, body: { ok: true, result: { academicYear: 2026, rounds: 2, exams: 2 } } })

    const exams = await examState()
    for (const id of [20, 21, 24]) expect(exams[id]).toEqual({ archived: false, reason: null, by: null })
    expect(exams[25]).toEqual({ archived: true, reason: 'recuperacao_substituida', by: null })
    expect(exams[10]).toEqual({ archived: true, reason: 'encerramento_ano_letivo', by: null })
    const after = await roundState()
    expect(after[rounds.printed]).toBeNull()
    expect(after[rounds.open]).toBeNull()
    expect(after[rounds.archivedBefore]).toBe(roundsBefore[rounds.archivedBefore])
    expect(await resultsSnapshot()).toBe(results)

    const audit = await pg.query<{ next_value: Record<string, unknown> }>(`select next_value from administrative_audit where action = 'recovery_year_restored'`)
    expect(audit.rows[0]!.next_value).toEqual({ academicYear: 2026, restoredRoundIds: [rounds.printed, rounds.open].sort((a, b) => a - b), restoredExamIds: [20, 21] })
    expect((await closing.academicYearClosingState()).recovery).toMatchObject({ rounds: 2, exams: 2, archived: null })
    expect((await as('d@x', () => post({ action: 'desarquivar_recuperacao', academicYear: 2026 }))).status).toBe(409)
  })

  it('reabrir o ano não desarquiva a recuperação', async () => {
    expect((await as('d@x', archive2026)).status).toBe(200)
    expect((await as('d@x', () => post({ action: 'reabrir', academicYear: 2026 }))).status).toBe(200)
    const exams = await examState()
    expect(exams[10]).toEqual({ archived: false, reason: null, by: null })
    for (const id of [20, 21]) expect(exams[id]).toEqual({ archived: true, reason: 'encerramento_recuperacao', by: DIRECTOR_ID })
    const after = await roundState()
    expect(after[rounds.printed]).not.toBeNull()
    expect(after[rounds.open]).not.toBeNull()
    // Com 2026 de novo vigente, o cartão passa a olhar a recuperação de 2025.
    expect((await closing.academicYearClosingState()).recovery).toMatchObject({ academicYear: 2025, rounds: 1, archived: null })
  })
})
