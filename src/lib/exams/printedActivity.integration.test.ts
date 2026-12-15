// Atividade impressa (14/12/2026) contra Postgres real em memória (PGlite).
//
// Regras verificadas:
// - a atividade segue finalizada → impressa → aplicada, pelo próprio criador;
//   a publicada no Forms e o Reforço ENEM não passam pela impressão;
// - o criador corrige a própria atividade e lança a nota no Classroom;
// - teia, domínio e trajetória contam questões de atividade com o mesmo peso
//   da prova, e a atividade sem bimestre usa o bimestre do Planejamento;
// - a recuperação continua lendo só provas;
// - arquivar o ano não muda nenhuma evidência.

import { NextRequest } from 'next/server'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createTestDb, pgliteInstalled } from '@/test/pgliteDb'

const state: { db?: unknown; email?: string } = {}
vi.mock('@/db/client', () => ({ get db() { return state.db } }))
vi.mock('@/auth/auth', () => ({ auth: async () => (state.email ? { user: { email: state.email } } : null) }))
// A descrição oficial da BNCC vem de um serviço externo; fora do teste.
vi.mock('@/lib/curriculum/bnccDescriptions', () => ({ enrichBnccDescriptions: async <T,>(skills: T[]) => skills }))

const COORD = { id: 1, role: 'coordenacao' }
const OWNER = { id: 2, role: 'professor', email: 'p@x' }
const OTHER = { id: 3, role: 'professor', email: 'o@x' }

const question = (number: number, code: string) => ({
  number, type: 'objetiva', statement: `Q${number}`, bnccStatus: 'mapeado', bnccCodes: [code], bnccSummary: `Habilidade ${code}`, curriculumSnapshot: { unitTitle: 'Números' },
  alternatives: ['A', 'B', 'C', 'D'].map((letter) => ({ letter, text: letter })), correctLetter: 'A',
})
const answer = (questionNumber: number, isCorrect: boolean) => ({
  questionNumber, type: 'objetiva', transcribedAnswer: 'A', correctLetter: 'A', isCorrect, aiSuggestedGrade: null, aiSuggestedFeedback: null, finalGrade: null, finalFeedback: null,
})

describe.skipIf(!pgliteInstalled())('atividade impressa (Postgres real)', { timeout: 60_000 }, () => {
  let pg: import('@electric-sql/pglite').PGlite
  let mastery: typeof import('@/lib/curriculum/masteryData')
  let studentMastery: typeof import('@/lib/curriculum/studentMastery')
  let recovery: typeof import('@/lib/recovery/recoveryService')
  let authorize: typeof import('@/lib/corrections/authorize')
  let roundId = 0

  const chapters = [{ rowIndex: 0, title: 'Números', content: null, bimester: 2, codes: ['EF07MA01'] }]

  async function insertExam(id: number, values: { kind: string; status: string; bimester: number | null; codes: string[]; createdBy?: number; assignedTo?: number | null; appliedAt?: string; course?: string | null }) {
    const questions = values.codes.map((code, index) => question(index + 1, code))
    const payload = { metadata: { questionCount: questions.length, objectiveCount: questions.length, discursiveCount: 0 }, questions }
    await pg.query(`insert into generated_exams (id, created_by, segment, grade_year, academic_year, subject, bimester, question_count, objective_count, discursive_count, exam_kind, status, generation_payload, assigned_to, classroom_course_id, applied_at)
      values ($1, $2, 'anos-finais', 7, 2026, 'Matemática', $3, $4, $4, 0, $5, $6, $7, $8, $9, $10)`, [
      id, values.createdBy ?? OWNER.id, values.bimester, questions.length, values.kind, values.status, JSON.stringify(payload),
      values.assignedTo === undefined ? OWNER.id : values.assignedTo, values.course === undefined ? 'C1' : values.course, values.appliedAt ?? '2026-05-15T12:00:00Z',
    ])
  }

  async function insertCorrection(examId: number, studentId: string, name: string, answers: ReturnType<typeof answer>[]) {
    await pg.query(`insert into exam_corrections (exam_id, classroom_student_id, student_name, answers, status, attendance_status, created_by) values ($1, $2, $3, $4, 'revisado', 'presente', 2)`,
      [examId, studentId, name, JSON.stringify(answers)])
  }

  async function insertPlan(bimester: number, codes: string[]) {
    const plan = await pg.query<{ id: number }>(`insert into curriculum_plans (academic_year, segment, grade_year, subject, bimester, created_by) values (2026, 'anos-finais', 7, 'Matemática', $1, 1) returning id`, [bimester])
    const version = await pg.query<{ id: number }>(`insert into curriculum_plan_versions (plan_id, version_number, status, created_by) values ($1, 1, 'aprovado', 1) returning id`, [plan.rows[0]!.id])
    const unit = await pg.query<{ id: number }>(`insert into curriculum_plan_units (version_id, position, title) values ($1, 0, 'Números') returning id`, [version.rows[0]!.id])
    for (const [position, code] of codes.entries()) {
      await pg.query(`insert into curriculum_plan_skills (unit_id, code, position) values ($1, $2, $3)`, [unit.rows[0]!.id, code, position])
    }
  }

  async function evidence(kinds?: readonly ('prova' | 'atividade')[], params: Record<string, string> = {}, bimester?: number) {
    const conditions = mastery.evidenceConditions(COORD, new URLSearchParams({ studentId: 'S1', ...params }), kinds)
    return (await mastery.loadEvidence(conditions, { bimester })).evidence
  }

  const evidenceKey = (item: Awaited<ReturnType<typeof evidence>>[number]) => `${item.source}:${item.bimester}:${item.examId}:${item.questionNumber}:${item.code}:${item.earnedPoints}/${item.possiblePoints}`

  async function diagnosis() {
    const round = await recovery.getRound(roundId, COORD)
    const result = await recovery.diagnoseStudents(round, COORD, chapters)
    return JSON.stringify([...result.entries()].sort(([a], [b]) => a.localeCompare(b)))
  }

  async function transition(examId: number, action: string, email: string) {
    state.email = email
    const { POST } = await import('@/app/api/exams/[examId]/status/route')
    const response = await POST(new NextRequest(`http://test.local/api/exams/${examId}/status`, { method: 'POST', body: JSON.stringify({ action }) }), { params: Promise.resolve({ examId: String(examId) }) })
    return { status: response.status, body: await response.json() }
  }

  async function examRow(id: number) {
    const rows = await pg.query<{ status: string; printed: boolean; applied: boolean }>(`select status, printed_at is not null as printed, applied_at is not null as applied from generated_exams where id = $1`, [id])
    return rows.rows[0]!
  }

  beforeAll(async () => {
    const created = await createTestDb()
    pg = created.pg
    state.db = created.db
    await pg.exec(`insert into users (id, name, email, role) values (1, 'Coord', 'c@x', 'coordenacao'), (2, 'Prof', 'p@x', 'professor'), (3, 'Outro', 'o@x', 'professor')`)
    // Planejamento: EF07MA01 no 2º bimestre; EF07MA09 só no 3º.
    await insertPlan(2, ['EF07MA01'])
    await insertPlan(3, ['EF07MA09'])

    // Prova do 2º bimestre: Ana acerta 1 de 3 em EF07MA01.
    await insertExam(10, { kind: 'prova', status: 'corrigido', bimester: 2, codes: ['EF07MA01', 'EF07MA01', 'EF07MA01'] })
    await insertCorrection(10, 'S1', 'Ana', [answer(1, true), answer(2, false), answer(3, false)])
    // Atividade sem bimestre, aplicada em maio (2º bim.): EF07MA01 (planejada no 2º),
    // EF07MA09 (planejada só no 3º, antecipação) e EF07MA99 (fora do planejamento).
    await insertExam(20, { kind: 'atividade', status: 'corrigido', bimester: null, codes: ['EF07MA01', 'EF07MA01', 'EF07MA09', 'EF07MA99'] })
    await insertCorrection(20, 'S1', 'Ana', [answer(1, true), answer(2, true), answer(3, false), answer(4, true)])
    // Atividade com bimestre explícito (4º): vale o dela, não o do Planejamento.
    await insertExam(21, { kind: 'atividade', status: 'corrigido', bimester: 4, codes: ['EF07MA01'] })
    await insertCorrection(21, 'S1', 'Ana', [answer(1, true)])
    // Prova sem bimestre continua fora (não há como situá-la).
    await insertExam(22, { kind: 'prova', status: 'corrigido', bimester: null, codes: ['EF07MA01'] })
    await insertCorrection(22, 'S1', 'Ana', [answer(1, true)])

    // Lote de recuperação do semestre, para comparar o diagnóstico.
    const round = await pg.query<{ id: number }>(`insert into recovery_rounds (classroom_course_id, class_label, academic_year, segment, grade_year, subject, bimester, semester, status, created_by)
      values ('C1', '7º A', 2026, 'anos-finais', 7, 'Matemática', null, 1, 'impresso', 1) returning id`)
    roundId = round.rows[0]!.id

    mastery = await import('@/lib/curriculum/masteryData')
    studentMastery = await import('@/lib/curriculum/studentMastery')
    recovery = await import('@/lib/recovery/recoveryService')
    authorize = await import('@/lib/corrections/authorize')
  }, 60_000)

  it('teia e domínio contam a atividade; o padrão (resultados) segue só com provas', async () => {
    expect((await evidence()).map(evidenceKey).sort()).toEqual([
      'prova:2:10:1:EF07MA01:1/1', 'prova:2:10:2:EF07MA01:0/1', 'prova:2:10:3:EF07MA01:0/1',
    ])
    expect((await evidence(mastery.LEARNING_EVIDENCE_KINDS)).map(evidenceKey).sort()).toEqual([
      'atividade:2:20:1:EF07MA01:1/1', 'atividade:2:20:2:EF07MA01:1/1',
      'atividade:2:20:4:EF07MA99:1/1',
      'atividade:3:20:3:EF07MA09:0/1',
      'atividade:4:21:1:EF07MA01:1/1',
      'prova:2:10:1:EF07MA01:1/1', 'prova:2:10:2:EF07MA01:0/1', 'prova:2:10:3:EF07MA01:0/1',
    ])
  })

  it('a questão de atividade pesa como a da prova e a origem fica contada', async () => {
    const items = await evidence(mastery.LEARNING_EVIDENCE_KINDS)
    const row = studentMastery.calculateStudentMastery([], items).find((item) => item.code === 'EF07MA01' && item.bimester === 2)!
    expect(row).toMatchObject({ itemCount: 5, activityItemCount: 2, assessmentCount: 2, earnedPoints: 3, possiblePoints: 5, masteryPercent: 60 })
  })

  it('o recorte por bimestre vale para a atividade depois de situada no Planejamento', async () => {
    expect((await evidence(mastery.LEARNING_EVIDENCE_KINDS, { bimester: '3' }, 3)).map(evidenceKey)).toEqual(['atividade:3:20:3:EF07MA09:0/1'])
    expect((await evidence(mastery.LEARNING_EVIDENCE_KINDS, { bimester: '2' }, 2)).map(evidenceKey).sort()).toEqual([
      'atividade:2:20:1:EF07MA01:1/1', 'atividade:2:20:2:EF07MA01:1/1', 'atividade:2:20:4:EF07MA99:1/1',
      'prova:2:10:1:EF07MA01:1/1', 'prova:2:10:2:EF07MA01:0/1', 'prova:2:10:3:EF07MA01:0/1',
    ])
  })

  it('a rota do domínio devolve a origem dos itens', async () => {
    state.email = 'c@x'
    const { GET } = await import('@/app/api/curriculum/student-mastery/route')
    const response = await GET(new NextRequest('http://test.local/api/curriculum/student-mastery?studentId=S1&bimester=2'))
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body.summary.activityItemCount).toBe(3)
    expect(body.rows.find((row: { code: string }) => row.code === 'EF07MA01')).toMatchObject({ bimester: 2, itemCount: 5, activityItemCount: 2, planned: true })
  })

  it('a recuperação não muda com as atividades corrigidas', async () => {
    const withActivities = await diagnosis()
    await pg.query(`delete from exam_corrections where exam_id in (20, 21)`)
    const withoutActivities = await diagnosis()
    expect(withActivities).toBe(withoutActivities)
    expect(withActivities).toContain('EF07MA01')
    // Devolve as correções das atividades para os testes seguintes.
    await insertCorrection(20, 'S1', 'Ana', [answer(1, true), answer(2, true), answer(3, false), answer(4, true)])
    await insertCorrection(21, 'S1', 'Ana', [answer(1, true)])
  })

  it('arquivar 2026 não muda nenhuma evidência da teia', async () => {
    const before = (await evidence(mastery.LEARNING_EVIDENCE_KINDS)).map(evidenceKey).sort()
    await pg.query(`insert into application_settings (key, value, updated_by) values ('current_academic_year', '2027', 1) on conflict (key) do update set value = excluded.value`)
    const archive = await import('./academicYearArchive')
    const plan = await archive.archiveAcademicYear(2026, COORD.id)
    expect(plan.toArchive).toEqual(expect.arrayContaining([10, 20, 21]))
    expect((await evidence(mastery.LEARNING_EVIDENCE_KINDS)).map(evidenceKey).sort()).toEqual(before)
    await archive.restoreAcademicYear(2026, COORD.id)
  })

  it('o criador corrige a própria atividade; outro professor não', async () => {
    await insertExam(30, { kind: 'atividade', status: 'aplicado', bimester: 2, codes: ['EF07MA01'], assignedTo: null })
    await insertExam(31, { kind: 'prova', status: 'aplicado', bimester: 2, codes: ['EF07MA01'], assignedTo: OTHER.id })
    expect(await authorize.loadExamAndAuthorize(30, OWNER.email)).not.toHaveProperty('error')
    const denied = await authorize.loadExamAndAuthorize(30, OTHER.email)
    expect('error' in denied && denied.error?.status).toBe(403)
    // Na prova, criar não basta: corrige quem foi atribuído.
    const provaOwner = await authorize.loadExamAndAuthorize(31, OWNER.email)
    expect('error' in provaOwner && provaOwner.error?.status).toBe(403)
  })

  it('a atividade é impressa antes de aplicada, pelo próprio criador', async () => {
    await insertExam(40, { kind: 'atividade', status: 'aprovado', bimester: 2, codes: ['EF07MA01'], course: null })
    expect(await transition(40, 'marcar_atividade_aplicada', OWNER.email)).toMatchObject({ status: 409 })
    expect(await transition(40, 'marcar_atividade_impressa', OTHER.email)).toMatchObject({ status: 403 })
    expect(await transition(40, 'marcar_impresso', OWNER.email)).toMatchObject({ status: 422 })
    expect(await transition(40, 'marcar_atividade_impressa', OWNER.email)).toMatchObject({ status: 200, body: { ok: true, readySheetAssignmentIds: [] } })
    expect(await examRow(40)).toMatchObject({ status: 'impresso', printed: true })
    expect(await transition(40, 'marcar_atividade_aplicada', OWNER.email)).toMatchObject({ status: 200 })
    expect(await examRow(40)).toMatchObject({ status: 'aplicado', applied: true })
  })

  it('atividade publicada no Forms e Reforço ENEM seguem sem impressão', async () => {
    await insertExam(41, { kind: 'atividade', status: 'aprovado', bimester: 2, codes: ['EF07MA01'] })
    await pg.query(`insert into activity_classroom_syncs (exam_id, course_id, coursework_id, form_id) values (41, 'C1', 'CW41', 'F41')`)
    expect(await transition(41, 'marcar_atividade_impressa', OWNER.email)).toMatchObject({ status: 422 })
    expect(await transition(41, 'marcar_atividade_aplicada', OWNER.email)).toMatchObject({ status: 200 })
    await insertExam(42, { kind: 'reforco_enem', status: 'aprovado', bimester: null, codes: ['EF07MA01'] })
    expect(await transition(42, 'marcar_atividade_impressa', OWNER.email)).toMatchObject({ status: 422 })
    expect(await examRow(42)).toMatchObject({ status: 'aprovado', printed: false })
  })

  it('lançar notas no Classroom vale para a atividade impressa, não para a do Forms', async () => {
    const { POST } = await import('@/app/api/exams/[examId]/return-grades/route')
    const call = async (examId: number) => {
      state.email = OWNER.email
      const response = await POST(new NextRequest(`http://test.local/api/exams/${examId}/return-grades`, { method: 'POST', body: '{}' }), { params: Promise.resolve({ examId: String(examId) }) })
      return { status: response!.status, body: await response!.json() }
    }
    // Atividade impressa passa da trava de tipo e para na falta de turma.
    expect(await call(40)).toMatchObject({ status: 409, body: { error: expect.stringContaining('Vincule uma turma') } })
    await pg.query(`update generated_exams set status = 'aplicado' where id = 41`)
    expect(await call(41)).toMatchObject({ status: 422 })
  })
})
