// Arquivamento em lote de um ano letivo contra Postgres real em memória
// (PGlite), com a migration 0071 aplicada junto com as demais.
//
// Regra de negócio verificada aqui: arquivar as provas de 2026 tira as PROVAS
// da lista ativa, mas os RESULTADOS dos alunos (correções, nota TRI, faltas,
// domínio, desempenho, diagnóstico da recuperação) ficam idênticos.

import { NextRequest } from 'next/server'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createTestDb, pgliteInstalled } from '@/test/pgliteDb'

const state: { db?: unknown; email?: string } = {}
vi.mock('@/db/client', () => ({ get db() { return state.db } }))
vi.mock('@/auth/auth', () => ({ auth: async () => (state.email ? { user: { email: state.email } } : null) }))
// O painel de Desempenho pede uma organização semântica à IA; fora do teste.
vi.mock('@/lib/ai/resultOrganizationDecision', () => ({ decideResultOrganization: async () => null }))

const COORD = { id: 1, role: 'coordenacao' }
const TEACHER = { id: 2, role: 'professor' }

const question = (number: number, code: string, unitTitle: string) => ({
  number, type: 'objetiva', statement: `Q${number}`, bnccStatus: 'mapeado', bnccCodes: [code], bnccSummary: `Habilidade ${code}`, curriculumSnapshot: { unitTitle },
})
const answer = (questionNumber: number, isCorrect: boolean) => ({
  questionNumber, type: 'objetiva', transcribedAnswer: 'A', correctLetter: 'A', isCorrect, aiSuggestedGrade: null, aiSuggestedFeedback: null, finalGrade: null, finalFeedback: null,
})
const triScore = { method: 'tri', tri: { score: 512, theta: 0.12, sem: 0.31, itemsUsed: 7, itemsTotal: 7, approximate: false }, noTriReason: null, percentual: { percent: 14.3, decimal: 1.43, gradedQuestions: 7, objectiveTotal: 7, objectiveCorrect: 1, incompleteAnswers: 0 } }

describe.skipIf(!pgliteInstalled())('arquivamento do ano letivo (Postgres real)', { timeout: 60_000 }, () => {
  let pg: import('@electric-sql/pglite').PGlite
  let archive: typeof import('./academicYearArchive')
  let mastery: typeof import('@/lib/curriculum/masteryData')
  let recovery: typeof import('@/lib/recovery/recoveryService')
  let authorize: typeof import('@/lib/corrections/authorize')
  let roundId = 0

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

  async function studentEvidence(studentId: string) {
    const params = new URLSearchParams({ studentId })
    const { evidence } = await mastery.loadEvidence(mastery.evidenceConditions(COORD, params))
    return evidence.map((item) => `${item.academicYear}:${item.bimester}:${item.examId}:${item.questionNumber}:${item.code}:${item.earnedPoints}/${item.possiblePoints}`).sort()
  }

  async function performanceBody(email: string, query = '') {
    state.email = email
    const { GET } = await import('@/app/api/analytics/performance/route')
    const response = await GET(new NextRequest(`http://test.local/api/analytics/performance${query}`))
    return { status: response.status, body: await response.json() }
  }

  async function diagnosis() {
    const round = await recovery.getRound(roundId, COORD)
    const result = await recovery.diagnoseStudents(round, COORD, chapters)
    return JSON.stringify([...result.entries()].sort(([a], [b]) => a.localeCompare(b)))
  }

  beforeAll(async () => {
    const created = await createTestDb()
    pg = created.pg
    state.db = created.db
    await pg.exec(`insert into users (id, name, email, role) values (1, 'Coord', 'c@x', 'coordenacao'), (2, 'Prof', 'p@x', 'professor')`)

    // 2026 — prova corrigida do 1º bim.: Ana fraca em EF07MA01 e em Geometria (capítulo), nota TRI gravada.
    await insertExam(10, { year: 2026, status: 'corrigido', bimester: 1 })
    await insertCorrection(10, 'S1', 'Ana', [answer(1, true), answer(2, false), answer(3, false), answer(4, false), answer(5, false), answer(6, false), answer(7, false)], 'revisado', 'presente', triScore)
    await insertCorrection(10, 'S2', 'Bruno', [1, 2, 3, 4, 5, 6, 7].map((n) => answer(n, true)), 'revisado')
    // 2026 — prova do 2º bim.: Ana faltou (vira "faltou ao bimestre" na recuperação).
    await insertExam(18, { year: 2026, status: 'corrigido', bimester: 2 })
    await insertCorrection(18, 'S1', 'Ana', [], 'pendente', 'ausente')
    await insertCorrection(18, 'S2', 'Bruno', [1, 2, 3, 4, 5, 6, 7].map((n) => answer(n, true)), 'revisado')
    // 2026 — ainda em correção: fica ativa. É de outro dono, para que a única
    // prova que prova "o professor 2 dá Matemática no C1" seja uma arquivada.
    await insertExam(11, { year: 2026, status: 'aplicado', bimester: 3, assignedTo: 1 })
    await insertCorrection(11, 'S1', 'Ana', [answer(1, true)], 'pendente')
    // 2026 — rascunho e atividade sem correção: arquivam.
    await insertExam(12, { year: 2026, status: 'rascunho', bimester: 4 })
    await insertExam(17, { year: 2026, kind: 'atividade', status: 'aprovado', bimester: 4 })
    // 2026 — já arquivada à mão antes: não entra no lote nem no "desfazer".
    await insertExam(13, { year: 2026, status: 'corrigido', bimester: 4, archived: true, reason: 'manual' })
    // 2025 e 2027: nunca tocadas.
    await insertExam(14, { year: 2025, status: 'corrigido', bimester: 1 })
    await insertCorrection(14, 'S1', 'Ana', [1, 2, 3, 4, 5, 6, 7].map((n) => answer(n, n % 2 === 0)), 'revisado', 'presente', triScore)
    await insertExam(15, { year: 2027, status: 'rascunho', bimester: 1 })
    // 2026 — recuperação de um lote ainda aberto (prova de outro dono): fica ativa.
    await insertExam(16, { year: 2026, kind: 'recuperacao', status: 'impresso', bimester: 1, assignedTo: 1 })
    const round = await pg.query<{ id: number }>(`insert into recovery_rounds (classroom_course_id, class_label, academic_year, segment, grade_year, subject, bimester, semester, status, created_by)
      values ('C1', '7º A', 2026, 'anos-finais', 7, 'Matemática', null, 1, 'impresso', 1) returning id`)
    roundId = round.rows[0]!.id
    await pg.query(`insert into recovery_students (round_id, classroom_student_id, student_name, status, exam_id, flagged_by) values ($1, 'S1', 'Ana', 'gerada', 16, 2)`, [roundId])

    archive = await import('./academicYearArchive')
    mastery = await import('@/lib/curriculum/masteryData')
    recovery = await import('@/lib/recovery/recoveryService')
    authorize = await import('@/lib/corrections/authorize')
  }, 60_000)

  it('a migration cria as colunas de autoria e motivo', async () => {
    const columns = await pg.query<{ column_name: string }>(`select column_name from information_schema.columns where table_name = 'generated_exams' and column_name in ('archived_by', 'archive_reason') order by column_name`)
    expect(columns.rows.map((row) => row.column_name)).toEqual(['archive_reason', 'archived_by'])
  })

  it('a prévia separa o que arquiva do que fica ativo, sem gravar nada', async () => {
    const before = await examState()
    const plan = await archive.planAcademicYearArchive(2026)
    expect(plan.toArchive.sort()).toEqual([10, 12, 17, 18])
    expect(plan.kept).toEqual({ inCorrection: [11], activeRecovery: [16] })
    expect(plan.alreadyArchived).toBe(1)
    expect(plan.byKind).toEqual({ prova: 3, atividade: 1 })
    expect(plan.preservedResults).toEqual({ corrections: 4, reviewed: 3 })
    expect(await examState()).toEqual(before)
  })

  it('arquiva 2026 e os resultados dos alunos ficam idênticos', async () => {
    const results = await resultsSnapshot()
    const evidenceAna = await studentEvidence('S1')
    const evidenceBruno = await studentEvidence('S2')
    const performance = await performanceBody('c@x')
    const performance2026 = await performanceBody('c@x', '?academicYear=2026')
    const professorPerformance = await performanceBody('p@x')
    const recoveryDiagnosis = await diagnosis()
    // Valor do cálculo anterior (conteúdo lido junto de cada correção); o atual
    // carrega o conteúdo uma vez por prova e precisa dar o mesmo diagnóstico.
    expect(JSON.parse(recoveryDiagnosis)).toEqual([["S1", {"weak": [{"code": "EF07MA01", "description": "Habilidade EF07MA01", "masteryPercent": 25, "itemCount": 4}, {"code": "CAP-1", "description": "Geometria", "masteryPercent": 0, "itemCount": 3, "chapterRowIndex": 1}, {"code": "FALTOU-2BIM", "description": "Faltou à prova do 2º bimestre: entra todo o conteúdo planejado do bimestre.", "masteryPercent": null, "itemCount": 0, "missedBimester": 2}], "insufficient": []}], ["S2", {"weak": [], "insufficient": []}]])
    const teacherQueue = await authorize.listAssignedRecoveryCorrections(TEACHER.id)
    expect(performance.status).toBe(200)
    expect(teacherQueue.map((row) => row.examId)).toEqual([16])
    expect(recoveryDiagnosis).toContain('EF07MA01')

    // Com 2026 vigente, arquivar 2026 é recusado: primeiro a coordenação
    // encerra o ano definindo 2027 em Configurações.
    const setCurrentYear = (year: number) => pg.query(`insert into application_settings (key, value, updated_by) values ('current_academic_year', $1, ${COORD.id})
      on conflict (key) do update set value = excluded.value`, [String(year)])
    await setCurrentYear(2026)
    const beforeBlocked = await examState()
    await expect(archive.archiveAcademicYear(2026, COORD.id)).rejects.toMatchObject({ status: 409 })
    expect(await examState()).toEqual(beforeBlocked)
    await setCurrentYear(2027)

    const plan = await archive.archiveAcademicYear(2026, COORD.id)
    expect(plan.toArchive.sort()).toEqual([10, 12, 17, 18])

    const state2026 = await examState()
    for (const id of [10, 12, 17, 18]) expect(state2026[id]).toEqual({ archived: true, reason: 'encerramento_ano_letivo', by: COORD.id })
    expect(state2026[11]).toEqual({ archived: false, reason: null, by: null })
    expect(state2026[16]).toEqual({ archived: false, reason: null, by: null })
    expect(state2026[13]).toEqual({ archived: true, reason: 'manual', by: null })
    expect(state2026[14]).toEqual({ archived: false, reason: null, by: null })
    expect(state2026[15]).toEqual({ archived: false, reason: null, by: null })

    // Resultado é permanente: nada mudou em exam_corrections, nem a nota TRI.
    expect(await resultsSnapshot()).toBe(results)
    // Domínio/trajetória/Teia (mesma fonte de evidência), Desempenho e recuperação.
    expect(await studentEvidence('S1')).toEqual(evidenceAna)
    expect(await studentEvidence('S2')).toEqual(evidenceBruno)
    expect(await performanceBody('c@x')).toEqual(performance)
    expect(await performanceBody('c@x', '?academicYear=2026')).toEqual(performance2026)
    expect(await performanceBody('p@x')).toEqual(professorPerformance)
    expect(await diagnosis()).toBe(recoveryDiagnosis)
    // O professor continua corrigindo a recuperação de 2026.
    expect((await authorize.listAssignedRecoveryCorrections(TEACHER.id)).map((row) => row.examId)).toEqual([16])

    const audit = await pg.query<{ action: string; next_value: { archivedExamIds: number[] } }>(`select action, next_value from administrative_audit where action = 'academic_year_archived'`)
    expect(audit.rows).toHaveLength(1)
    expect(audit.rows[0]!.next_value.archivedExamIds.sort()).toEqual([10, 12, 17, 18])
  })

  it('rodar de novo não arquiva nada a mais nem mexe nas que ficaram ativas', async () => {
    const plan = await archive.archiveAcademicYear(2026, COORD.id)
    expect(plan.toArchive).toEqual([])
    expect(plan.kept).toEqual({ inCorrection: [11], activeRecovery: [16] })
  })

  it('a visão geral mostra o lote de 2026 para desfazer', async () => {
    const overview = await archive.academicYearArchiveOverview()
    expect(overview.find((row) => row.academicYear === 2026)).toEqual({ academicYear: 2026, active: 2, archived: 5, yearBatch: 4 })
  })

  it('em prova arquivada não se apaga nem se zera resultado', async () => {
    const results = await resultsSnapshot()
    const { purgeExamScanData } = await import('@/lib/scan-ingest/purgeExamScanData')
    await expect(purgeExamScanData(10)).rejects.toThrow('arquivada')

    state.email = 'c@x'
    const { DELETE } = await import('@/app/api/exams/[examId]/corrections/[correctionId]/route')
    const correction = await pg.query<{ id: number }>(`select id from exam_corrections where exam_id = 10 order by id limit 1`)
    const response = await DELETE(new NextRequest('http://test.local/x', { method: 'DELETE' }), { params: Promise.resolve({ examId: '10', correctionId: String(correction.rows[0]!.id) }) })
    expect(response?.status).toBe(409)
    expect(await resultsSnapshot()).toBe(results)
  })

  it('a API é só da coordenação/direção e exige a confirmação digitada', async () => {
    const route = await import('@/app/api/admin/academic-year-archive/route')
    const post = (confirmation: string) => new NextRequest('http://test.local/api/admin/academic-year-archive', {
      method: 'POST', body: JSON.stringify({ academicYear: 2027, confirmation }), headers: { 'Content-Type': 'application/json' },
    })

    state.email = 'p@x'
    expect((await route.GET(new NextRequest('http://test.local/api/admin/academic-year-archive?academicYear=2026'))).status).toBe(403)
    expect((await route.POST(post('ARQUIVAR 2027'))).status).toBe(403)

    state.email = 'c@x'
    const preview = await route.GET(new NextRequest('http://test.local/api/admin/academic-year-archive?academicYear=2026'))
    expect(preview.status).toBe(200)
    expect((await preview.json()).preview).toMatchObject({ blockedReason: null, toArchive: 0, kept: { inCorrection: 1, activeRecovery: 1 }, confirmationText: 'ARQUIVAR 2026' })
    expect((await route.POST(post('arquivar 2026'))).status).toBe(400)
    // 2027 é o vigente: a prévia explica o bloqueio e o arquivamento é recusado.
    const current = await route.GET(new NextRequest('http://test.local/api/admin/academic-year-archive?academicYear=2027'))
    expect((await current.json()).preview.blockedReason).toContain('2027 é o ano letivo vigente')
    expect((await route.POST(post('ARQUIVAR 2027'))).status).toBe(409)
    expect((await examState())[15]).toEqual({ archived: false, reason: null, by: null })
  })

  it('desfazer devolve só o lote do ano; a arquivada à mão continua arquivada', async () => {
    const results = await resultsSnapshot()
    const restored = await archive.restoreAcademicYear(2026, COORD.id)
    expect(restored).toEqual({ academicYear: 2026, restored: 4 })
    const after = await examState()
    for (const id of [10, 12, 17, 18]) expect(after[id]).toEqual({ archived: false, reason: null, by: null })
    expect(after[13]).toEqual({ archived: true, reason: 'manual', by: null })
    expect(await resultsSnapshot()).toBe(results)
    const audit = await pg.query(`select 1 from administrative_audit where action = 'academic_year_restored'`)
    expect(audit.rows).toHaveLength(1)
  })
})
