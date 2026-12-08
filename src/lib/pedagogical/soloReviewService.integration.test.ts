import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import type { SQL } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import * as schema from '@/db/schema'
import { IMPORTED_SOLO_PLACEHOLDER } from './soloReviewTypes'

const fixture = vi.hoisted(() => ({
  db: undefined as unknown, user: { id: 3, role: 'professor' }, generate: vi.fn(),
}))
vi.mock('@/db/client', () => ({ get db() { return fixture.db } }))
vi.mock('@/app/api/pedagogical/_helpers/auth', () => ({
  getCurrentApiUser: async () => ({ user: fixture.user }),
}))
vi.mock('@/lib/gemini/structuredRepair', () => ({ generateValidatedStructuredContent: fixture.generate }))

import { listSoloReview, saveSoloReview, SoloReviewConflict } from './soloReviewService'
import { enqueueExpectedSolo, enqueueObservedSolo } from './enqueueSoloAutomation'
import { runSoloAutomation } from './soloAutomationJob'
import { SOLO_AUTOMATIC_PREFIX, soloInputVersion } from './soloAutomationPolicy'
import { eq } from 'drizzle-orm'
import type { ExamGenerationResult } from '@/lib/gemini/examSchema'
import type { CorrectionAnswer } from '@/types/correction'
import { requestSoloSuggestions, submitSoloReview } from '@/app/(app)/desempenho/revisao-solo/actions'

const pg = new PGlite()
const connection = drizzle(pg, { schema })
type Transaction = Parameters<Parameters<typeof connection.transaction>[0]>[0]
const filters = { subject: 'Ciências', academicYear: 2026, bimester: 4, classroomCourseId: '8A', assignedTo: 2 }

// O Drizzle com Postgres.js retorna linhas diretamente. O PGlite as envolve em rows.
function asProductionRows(client: typeof connection | Transaction) {
  return new Proxy(client, {
    get(target, key) {
      if (key === 'execute') return async (query: SQL) => (await target.execute(query)).rows
      if (key === 'transaction') return (run: (tx: unknown) => Promise<unknown>) =>
        target.transaction((tx) => run(asProductionRows(tx)))
      const value = Reflect.get(target, key)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

beforeAll(async () => {
  fixture.db = asProductionRows(connection)
  await pg.exec(`
    CREATE TABLE generated_exams (id int PRIMARY KEY, subject text, grade_year int, academic_year int,
      bimester int, segment text, classroom_course_id text, exam_kind text, assigned_to int, generation_payload jsonb);
    CREATE TABLE exam_corrections (id int PRIMARY KEY, exam_id int, student_name text, status text, attendance_status text, answers jsonb);
    CREATE TABLE pedagogical_taxonomies (id int PRIMARY KEY, code text, manual_version text, is_active boolean);
    CREATE TABLE pedagogical_categories (id int PRIMARY KEY, taxonomy_id int, code text, is_active boolean);
    CREATE TABLE pedagogical_classifications (
      id serial PRIMARY KEY, classifiable_type text, classifiable_id int, classifiable_sub_id int,
      taxonomy_id int, category_id int, classification_code text, is_primary boolean DEFAULT true,
      confidence real, source text, status text, is_current boolean NOT NULL DEFAULT true, explanation text, evidence text,
      manual_version text, model_provider text, model_name text, prompt_version text, version int DEFAULT 1,
      supersedes_id int, created_by int, approved_by int, approved_at timestamp, created_at timestamp DEFAULT now(), updated_at timestamp
    );
    CREATE UNIQUE INDEX one_current ON pedagogical_classifications
      (classifiable_type, classifiable_id, classifiable_sub_id, taxonomy_id) WHERE is_current;
    CREATE TABLE pedagogical_classification_audit (
      id serial PRIMARY KEY, classification_id int, action text, previous_value jsonb,
      new_value jsonb, reason text, performed_by int, performed_at timestamp DEFAULT now(), created_at timestamp DEFAULT now()
    );
    INSERT INTO pedagogical_taxonomies VALUES (1, 'SOLO_EXPECTED', 'v1', true), (2, 'SOLO_OBSERVED', 'v1', true);
    INSERT INTO pedagogical_categories VALUES (1, 1, 'RELACIONAL', true), (2, 2, 'RELACIONAL', true), (3, 2, 'MULTIESTRUTURAL', true);
  `)
  const placeholder = { confidence: 0, justification: IMPORTED_SOLO_PLACEHOLDER, categoryCode: 'UNIESTRUTURAL' }
  const payload = { questions: [
    { number: 1, type: 'objetiva', statement: 'Enunciado 1', correctLetter: 'A', pedagogicalClassification: { soloExpected: placeholder } },
    { number: 2, type: 'descritiva', statement: 'Enunciado 2', expectedAnswer: 'Gabarito 2', pedagogicalClassification: { soloExpected: placeholder } },
  ] }
  const answers = [{ questionNumber: 1, type: 'objetiva', isCorrect: false },
    { questionNumber: 2, type: 'descritiva', transcribedAnswer: 'Resposta de teste', finalGrade: 7 }]
  await pg.query(`INSERT INTO generated_exams VALUES
    (10, 'Ciências', 8, 2026, 4, 'anos-finais', '8A', 'prova', 2, $1),
    (20, 'Ciências', 8, 2026, 4, 'anos-finais', '8B', 'prova', 2, $1),
    (30, 'Ciências', 8, 2026, 4, 'anos-finais', '8C', 'prova', 2, $1)`, [JSON.stringify(payload)])
  await pg.query(`INSERT INTO exam_corrections VALUES
    (11, 10, 'Aluno A', 'revisado', 'presente', $1),
    (12, 10, 'Aluno B', 'revisado', 'presente', $1),
    (13, 10, 'Aluno C', 'revisado', 'presente', $1),
    (14, 10, 'Aluno D', 'pendente', 'presente', $1),
    (21, 20, 'Aluno E', 'revisado', 'presente', $1)`, [JSON.stringify(answers)])
  await pg.exec(`INSERT INTO pedagogical_classifications
    (classifiable_type, classifiable_id, classifiable_sub_id, taxonomy_id, category_id, classification_code, source, status, is_current, evidence)
    SELECT 'exam_correction_answer', id, 2, 2, 2, 'RELACIONAL', 'AI', 'sugerida', true, 'Evidência de teste'
    FROM exam_corrections ORDER BY id`)
  await pg.exec(`
    ALTER TABLE generated_exams ADD COLUMN status text DEFAULT 'aprovado', ADD COLUMN archived_at timestamp;
    ALTER TABLE exam_corrections ADD COLUMN updated_at timestamp;
    CREATE TABLE generation_jobs (id serial PRIMARY KEY, batch_id int, job_type text, payload jsonb,
      status text DEFAULT 'pendente', priority int, attempts int, max_attempts int, result_exam_id int,
      result_ref jsonb, error_message text, requested_by int, created_at timestamp DEFAULT now(), started_at timestamp,
      finished_at timestamp, available_at timestamp, last_heartbeat_at timestamp);
  `)
}, 30_000)

afterAll(async () => { await pg.close() })

it('mantém filtros, deduplica questões e exclui correções pendentes', async () => {
  const questions = await listSoloReview(filters, 'questoes', 1)
  expect(questions.total).toBe(2)
  expect(questions.rows.map((item) => [item.examId, item.questionNumber])).toEqual([[10, 1], [10, 2]])
  const discursive = await listSoloReview(filters, 'discursivas', 1)
  expect(discursive.total).toBe(3)
  expect(discursive.rows[0]).toMatchObject({ question: { expectedAnswer: 'Gabarito 2' }, studentAnswer: 'Resposta de teste', evidence: 'Evidência de teste' })
  expect((await listSoloReview({ ...filters, answerType: 'objetiva' }, 'discursivas', 1)).total).toBe(0)
  expect((await listSoloReview({ ...filters, answerType: 'descritiva' }, 'questoes', 1)).total).toBe(1)
})

it('faz as quatro decisões com auditoria e impede revisão fora do recorte ou repetida', async () => {
  const expected = { action: 'classificar', examId: 10, questionNumber: 1, category: 'RELACIONAL', reason: 'Integra elementos.' } as const
  expect((await submitSoloReview(filters, expected)).error).toContain('Direção e Coordenação')
  fixture.user.role = 'direcao'
  expect(await submitSoloReview(filters, expected)).toEqual({ error: null })
  expect((await listSoloReview(filters, 'questoes', 1)).total).toBe(1)
  await expect(saveSoloReview(filters, expected, 3)).rejects.toBeInstanceOf(SoloReviewConflict)
  await expect(saveSoloReview(filters, { ...expected, examId: 20 }, 3)).rejects.toBeInstanceOf(SoloReviewConflict)
  await expect(saveSoloReview(filters, { action: 'aprovar', classificationId: 5, classificationKind: 'discursivas' }, 3)).rejects.toBeInstanceOf(SoloReviewConflict)

  fixture.user.role = 'coordenacao'
  expect(await submitSoloReview(filters, { action: 'aprovar', classificationId: 1 })).toEqual({ error: null })
  expect(await submitSoloReview(filters, { action: 'ajustar', classificationId: 2, category: 'MULTIESTRUTURAL', reason: 'Elementos sem conexão.' })).toEqual({ error: null })
  expect(await submitSoloReview(filters, { action: 'rejeitar', classificationId: 3, reason: 'Evidência inconclusiva.' })).toEqual({ error: null })
  expect((await listSoloReview(filters, 'discursivas', 1)).total).toBe(0)
  const adjusted = await pg.query('SELECT classification_code, source, status, approved_by, supersedes_id FROM pedagogical_classifications WHERE supersedes_id=2')
  expect(adjusted.rows).toEqual([{ classification_code: 'MULTIESTRUTURAL', source: 'PEDAGOGICAL_REVIEW', status: 'aprovada', approved_by: 3, supersedes_id: 2 }])
  const audit = await pg.query('SELECT action, performed_by FROM pedagogical_classification_audit ORDER BY id')
  expect(audit.rows).toEqual(['approved', 'approved', 'superseded', 'edited', 'rejected'].map((action) => ({ action, performed_by: 3 })))
})

it('gera sugestões para uma prova sem correções, exige evidência e permite aprovar o nível esperado', async () => {
  const recorte = { ...filters, classroomCourseId: '8C', answerType: 'objetiva' }
  expect((await listSoloReview({ ...filters, classroomCourseId: '8C' }, 'questoes', 1)).total).toBe(2)
  fixture.user.role = 'professor'
  expect((await requestSoloSuggestions(recorte, 30)).error).toContain('Direção e Coordenação')
  expect(fixture.generate).not.toHaveBeenCalled()
  fixture.user.role = 'direcao'
  fixture.generate.mockImplementationOnce(async ({ prompt, validate }) => {
    expect(prompt).toContain('Enunciado 1')
    expect(prompt).not.toContain('Enunciado 2')
    expect(prompt).not.toContain('Resposta de teste')
    const hallucinated = { number: 1, category: 'RELACIONAL', justification: 'Relaciona elementos.', evidenceId: 500 }
    expect(validate({ questions: [hallucinated] }).issues).toHaveLength(1)
    const checked = validate({ questions: [{ ...hallucinated, evidenceId: 1 }] })
    expect(checked.issues).toEqual([])
    return checked
  })
  expect(await requestSoloSuggestions(recorte, 30)).toEqual({ error: null, saved: 1, withoutEvidence: 0 })
  const planned = await listSoloReview({ ...filters, classroomCourseId: '8C' }, 'questoes', 1)
  const suggestion = planned.rows.find((row) => row.questionNumber === 1)
  expect(suggestion).toMatchObject({ classificationSource: 'AI', category: 'RELACIONAL', evidence: 'Enunciado 1' })
  expect(await requestSoloSuggestions(recorte, 30)).toEqual({ error: null, saved: 0, withoutEvidence: 0 })
  expect(fixture.generate).toHaveBeenCalledTimes(1)
  expect(await submitSoloReview(recorte, { action: 'aprovar', classificationKind: 'questoes', classificationId: suggestion?.classificationId })).toEqual({ error: null })
  expect((await listSoloReview({ ...filters, classroomCourseId: '8C' }, 'questoes', 1)).rows.map((row) => row.questionNumber)).toEqual([2])
})

it('deduplica os gatilhos da prova e registra o nível esperado sem substituir a aprovação humana', async () => {
  const [exam] = await connection.select({ data: schema.generatedExams.generationPayload })
    .from(schema.generatedExams).where(eq(schema.generatedExams.id, 30))
  const payload = exam.data as ExamGenerationResult
  const job = { examId: 30, version: soloInputVersion(payload) }
  await enqueueExpectedSolo(30, payload, 3)
  await enqueueExpectedSolo(30, payload, 3)
  const jobs = await pg.query('SELECT job_type, payload FROM generation_jobs')
  expect(jobs.rows).toEqual([{ job_type: 'classificar_solo_prova', payload: job }])

  fixture.generate.mockImplementationOnce(async ({ prompt, validate }) => {
    expect(prompt).toContain('Enunciado 2')
    expect(prompt).not.toContain('Enunciado 1')
    return validate({ questions: [{ number: 2, category: 'RELACIONAL', justification: 'Relaciona elementos.', evidenceId: 1 }] })
  })
  expect(await runSoloAutomation(job)).toEqual({ saved: 1, withoutEvidence: 0, stale: false })
  expect(await runSoloAutomation(job)).toEqual({ saved: 0, withoutEvidence: 0, stale: false })
  const classifications = await pg.query(`SELECT classifiable_sub_id, approved_by, prompt_version, evidence, status
    FROM pedagogical_classifications WHERE classifiable_id=30 AND is_current ORDER BY classifiable_sub_id`)
  expect(classifications.rows).toMatchObject([
    { classifiable_sub_id: 1, approved_by: 3, evidence: 'Enunciado 1', status: 'aprovada' },
    { classifiable_sub_id: 2, approved_by: null, prompt_version: SOLO_AUTOMATIC_PREFIX + job.version, evidence: 'Enunciado 2', status: 'aprovada' },
  ])
})

it('classifica apenas uma resposta revisada com evidência verificável e ignora o texto desatualizado', async () => {
  await pg.exec("UPDATE generated_exams SET status='parcialmente_corrigida' WHERE id=20")
  const [exam] = await connection.select({ data: schema.generatedExams.generationPayload })
    .from(schema.generatedExams).where(eq(schema.generatedExams.id, 20))
  const [correction] = await connection.select({ answers: schema.examCorrections.answers })
    .from(schema.examCorrections).where(eq(schema.examCorrections.id, 21))
  const payload = exam.data as ExamGenerationResult
  const answers = correction.answers as CorrectionAnswer[]
  const job = { examId: 20, correctionId: 21, version: soloInputVersion(payload, answers) }
  await enqueueObservedSolo(20, 21, payload, answers, 3)
  await enqueueObservedSolo(20, 21, payload, answers, 3)
  const jobs = await pg.query("SELECT payload FROM generation_jobs WHERE job_type='classificar_solo_respostas'")
  expect(jobs.rows).toEqual([{ payload: job }])
  expect(await runSoloAutomation({ ...job, version: '0'.repeat(64) })).toEqual({ saved: 0, withoutEvidence: 0, stale: true })
  await pg.exec(`UPDATE generation_jobs SET status='concluido', result_ref='{"stale":true}'::jsonb
    WHERE job_type='classificar_solo_respostas'`)
  await enqueueObservedSolo(20, 21, payload, answers, 3)
  await enqueueObservedSolo(20, 21, payload, answers, 3)
  expect((await pg.query("SELECT status FROM generation_jobs WHERE job_type='classificar_solo_respostas' ORDER BY id")).rows)
    .toEqual([{ status: 'concluido' }, { status: 'pendente' }])

  const result = { number: 2, category: 'RELACIONAL', confidence: 0.9, justification: 'Relaciona elementos.', evidenceIds: [1] }
  fixture.generate.mockImplementationOnce(async ({ prompt, validate }) => {
    expect(prompt).toContain('Resposta de teste')
    expect(validate({ answers: [{ ...result, evidenceIds: [3] }] }).issues).toHaveLength(1)
    return validate({ answers: [{ ...result, category: null, evidenceIds: [] }] })
  })
  expect(await runSoloAutomation(job)).toEqual({ saved: 0, withoutEvidence: 1, stale: false })
  fixture.generate.mockImplementationOnce(async ({ validate }) => validate({ answers: [result] }))
  expect(await runSoloAutomation(job)).toEqual({ saved: 1, withoutEvidence: 0, stale: false })
  const classifications = await pg.query(`SELECT classifiable_sub_id, approved_by, prompt_version, evidence, status
    FROM pedagogical_classifications WHERE classifiable_id=21 AND is_current`)
  expect(classifications.rows).toMatchObject([
    { classifiable_sub_id: 2, approved_by: null, prompt_version: SOLO_AUTOMATIC_PREFIX + job.version, evidence: 'Resposta de teste', status: 'aprovada' },
  ])
})

it('reaproveita evidência literal após a revisão e reserva o conteúdo alterado para a IA', async () => {
  await pg.exec(`
    INSERT INTO exam_corrections (id, exam_id, student_name, status, attendance_status, answers, updated_at)
    SELECT ids.id, c.exam_id, c.student_name, c.status, c.attendance_status, c.answers, ids.updated_at
    FROM exam_corrections c CROSS JOIN (VALUES (22, TIMESTAMP '2026-11-01'), (23, TIMESTAMP '2026-11-10')) ids(id, updated_at)
    WHERE c.id=21;
    INSERT INTO pedagogical_classifications
      (classifiable_type, classifiable_id, classifiable_sub_id, taxonomy_id, category_id, classification_code,
       source, status, confidence, explanation, evidence, prompt_version, created_at)
    SELECT 'exam_correction_answer', id, 2, 2, 2, 'RELACIONAL', 'AI', 'sugerida', 0.9,
      'Relaciona elementos.', '"Resposta de teste"', 'solo-observed-v1', '2026-11-05'
    FROM exam_corrections WHERE id IN (22,23);
  `)
  const [exam] = await connection.select({ data: schema.generatedExams.generationPayload })
    .from(schema.generatedExams).where(eq(schema.generatedExams.id, 20))
  const [correction] = await connection.select({ answers: schema.examCorrections.answers })
    .from(schema.examCorrections).where(eq(schema.examCorrections.id, 21))
  const version = soloInputVersion(exam.data as ExamGenerationResult, correction.answers as CorrectionAnswer[])
  fixture.generate.mockClear()
  expect(await runSoloAutomation({ examId: 20, correctionId: 22, version }, { allowModelCalls: false }))
    .toEqual({ saved: 1, withoutEvidence: 0, stale: false })
  expect(await runSoloAutomation({ examId: 20, correctionId: 23, version }, { allowModelCalls: false }))
    .toEqual({ saved: 0, withoutEvidence: 1, stale: false })
  expect(fixture.generate).not.toHaveBeenCalled()
  const classifications = await pg.query(`SELECT classifiable_id, approved_by, evidence, status
    FROM pedagogical_classifications WHERE classifiable_id IN (22,23) AND is_current ORDER BY classifiable_id`)
  expect(classifications.rows).toEqual([
    { classifiable_id: 22, approved_by: null, evidence: 'Resposta de teste', status: 'aprovada' },
    { classifiable_id: 23, approved_by: null, evidence: '"Resposta de teste"', status: 'sugerida' },
  ])
})
