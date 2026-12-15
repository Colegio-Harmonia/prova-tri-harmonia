// Prova arquivada é só leitura, contra Postgres real em memória (PGlite).
//
// Regra de negócio: o resultado dos alunos (respostas, notas, nota TRI) é
// histórico permanente. Nenhuma rota, processo automático ou pontuação pode
// alterá-lo enquanto a prova estiver arquivada.

import { NextRequest } from 'next/server'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createTestDb, pgliteInstalled } from '@/test/pgliteDb'

const state: { db?: unknown; email?: string } = {}
vi.mock('@/db/client', () => ({ get db() { return state.db } }))
vi.mock('@/auth/auth', () => ({ auth: async () => (state.email ? { user: { email: state.email } } : null) }))
// Nenhum caminho travado pode chegar a ler o arquivo do scan.
const storage = vi.hoisted(() => ({ download: vi.fn(async () => { throw new Error('não deveria ler o scan') }) }))
vi.mock('@/lib/scan-ingest/privateScanContent', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/scan-ingest/privateScanContent')>()),
  downloadPrivateScanBytes: storage.download,
}))

const EXAM = 20
const objective = (number: number) => ({ number, type: 'objetiva', statement: `Q${number}`, weight: 1, bloomLevel: 'Aplicar', bnccStatus: 'mapeado', bnccCodes: ['EF07MA01'], alternatives: ['a', 'b', 'c', 'd'], correctLetter: 'A' })
const discursive = (number: number) => ({ number, type: 'descritiva', statement: `Q${number}`, weight: 2, bloomLevel: 'Analisar', bnccStatus: 'mapeado', bnccCodes: ['EF07MA01'], expectedAnswer: 'Resposta' })
const payload = { metadata: { questionCount: 3, objectiveCount: 2, discursiveCount: 1 }, questions: [objective(1), objective(2), discursive(3)] }
const answers = (correct: boolean, discursiveGrade: number | null) => [
  { questionNumber: 1, type: 'objetiva', transcribedAnswer: 'A', correctLetter: 'A', isCorrect: correct, weight: 1, aiSuggestedGrade: null, aiSuggestedFeedback: null, finalGrade: correct ? 1 : 0, finalFeedback: null },
  { questionNumber: 2, type: 'objetiva', transcribedAnswer: 'B', correctLetter: 'A', isCorrect: false, weight: 1, aiSuggestedGrade: null, aiSuggestedFeedback: null, finalGrade: 0, finalFeedback: null },
  { questionNumber: 3, type: 'descritiva', transcribedAnswer: '', weight: 2, aiSuggestedGrade: null, aiSuggestedFeedback: null, finalGrade: discursiveGrade, finalFeedback: null },
]
// Nota gravada antes do arquivamento, de propósito diferente do que a
// pontuação calcularia hoje: se alguém repontuar, o teste percebe.
const recordedScore = { method: 'percentual', percentual: { percent: 77.7, decimal: 7.77, gradedQuestions: 3, objectiveTotal: 2, objectiveCorrect: 1, incompleteAnswers: 0 } }

describe.skipIf(!pgliteInstalled())('prova arquivada é só leitura (Postgres real)', { timeout: 60_000 }, () => {
  let pg: import('@electric-sql/pglite').PGlite

  /** Tudo que é resultado de aluno, numa forma comparável byte a byte. */
  async function resultsSnapshot() {
    const rows = await pg.query(`select id, exam_id, classroom_student_id, student_name, answers, status, attendance_status, score_result, updated_at, grade_returned_at from exam_corrections order by id`)
    return JSON.stringify(rows.rows)
  }

  const req = (method: string, body?: unknown) => new NextRequest('http://test.local/x', {
    method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }),
  })
  const params = <T extends Record<string, string>>(value: T) => ({ params: Promise.resolve(value) })

  beforeAll(async () => {
    const created = await createTestDb()
    pg = created.pg
    state.db = created.db
    await pg.exec(`insert into users (id, name, email, role) values (1, 'Coord', 'c@x', 'coordenacao'), (2, 'Prof', 'p@x', 'professor')`)
    await pg.query(`insert into generated_exams (id, created_by, segment, grade_year, academic_year, subject, bimester, question_count, objective_count, discursive_count, exam_kind, status, generation_payload, assigned_to, classroom_course_id, archived_at, archived_by, archive_reason, scoring_method)
      values ($1, 2, 'anos-finais', 7, 2026, 'Matemática', 1, 3, 2, 1, 'prova', 'corrigido', $2, 2, 'C1', now(), 1, 'encerramento_ano_letivo', 'percentual')`, [EXAM, JSON.stringify(payload)])
    const correction = (id: number, student: string, name: string, status: string, body: unknown, score: unknown) => pg.query(
      `insert into exam_corrections (id, exam_id, classroom_student_id, student_name, answers, status, attendance_status, created_by, score_result) values ($1, $2, $3, $4, $5, $6, 'presente', 2, $7)`,
      [id, EXAM, student, name, JSON.stringify(body), status, score === null ? null : JSON.stringify(score)])
    await correction(101, 'S1', 'Ana', 'revisado', answers(true, 1.5), recordedScore)
    await correction(102, 'S2', 'Bruno', 'revisado', answers(false, 2), null)
    await correction(103, 'S3', 'Caio', 'pendente', answers(false, null), null)

    // Folha emitida da Ana, com scan já lido (página objetiva e discursiva).
    await pg.exec(`insert into exam_sheet_assignments (id, exam_id, exam_correction_id, classroom_student_id, student_name_snapshot, public_id, issued_by, status)
      values (201, ${EXAM}, 101, 'S1', 'Ana', 'pub-ana', 1, 'emitida')`)
    await pg.exec(`insert into exam_scan_uploads (id, exam_id, mime_type, byte_size, sha256, created_by, status, drive_file_id) values
      (301, ${EXAM}, 'application/pdf', 10, 'aa', 2, 'archived', 'drive-301'),
      (302, ${EXAM}, 'application/pdf', 10, 'bb', 2, 'archived', 'drive-302')`)
    await pg.exec(`insert into exam_scan_pages (id, upload_id, page_index, sheet_assignment_id, sheet_page_number, status, canonical_drive_file_id) values
      (401, 301, 1, 201, 1, 'processed', 'canon-401'),
      (403, 301, 2, 201, 2, 'processed', 'canon-403'),
      (402, 302, 1, null, null, 'pending', null)`)
    await pg.exec(`insert into exam_scan_readings (id, page_id, question_number, kind, suggested_letter, review_status) values
      (501, 401, 1, 'objective', 'A', 'pending'),
      (502, 403, 3, 'discursive', null, 'pending')`)
    await pg.exec(`insert into exam_scan_processing_attempts (id, upload_id, attempt_number, requested_by, status) values (601, 302, 1, 2, 'queued')`)
  })

  it('as telas recusam (409) toda alteração e o resultado dos alunos não muda', async () => {
    const before = await resultsSnapshot()
    state.email = 'c@x'
    const id = String(EXAM)
    // Os handlers de prova declaram `| undefined` no retorno (herdado de
    // loadExamAndAuthorize); na prática sempre respondem.
    const calls: Array<[string, () => Promise<Response | undefined>]> = [
      ['sugestão de nota por IA', async () => (await import('@/app/api/exams/[examId]/corrections/[correctionId]/suggest/route')).POST(req('POST', {}), params({ examId: id, correctionId: '102' }))],
      ['importar alunos', async () => (await import('@/app/api/exams/[examId]/corrections/import/route')).POST(req('POST'), params({ examId: id }))],
      ['pedir transcrição', async () => (await import('@/app/api/exams/[examId]/corrections/[correctionId]/scan-evidence/route')).POST(req('POST', { questionNumber: 3 }), params({ examId: id, correctionId: '101' }))],
      ['associar scan', async () => (await import('@/app/api/exams/[examId]/scans/[uploadId]/associate/route')).POST(req('POST', { correctionId: 102 }), params({ examId: id, uploadId: '302' }))],
      ['substituir scan duplicado', async () => (await import('@/app/api/exams/[examId]/scans/[uploadId]/replace-duplicate/route')).POST(req('POST', {}), params({ examId: id, uploadId: '301' }))],
      ['revisar leitura', async () => (await import('@/app/api/exams/[examId]/scan-readings/[readingId]/review/route')).PATCH(req('PATCH', { decision: 'accepted', confirmedLetter: 'B' }), params({ examId: id, readingId: '501' }))],
      ['descartar scan com aluno', async () => (await import('@/app/api/exams/[examId]/scans/[uploadId]/cancel/route')).DELETE(req('DELETE'), params({ examId: id, uploadId: '301' }))],
      ['mudar status', async () => (await import('@/app/api/exams/[examId]/status/route')).POST(req('POST', { action: 'marcar_corrigido' }), params({ examId: id }))],
    ]
    for (const [label, call] of calls) {
      const response = (await call())!
      expect({ label, status: response.status }).toEqual({ label, status: 409 })
      expect(((await response.json()) as { error: string }).error).toContain('Prova arquivada')
    }
    expect(await resultsSnapshot()).toBe(before)
    const evidence = await pg.query(`select (select count(*) from exam_scan_pages where upload_id = 301)::int as pages, (select review_status from exam_scan_readings where id = 501) as review`)
    expect(evidence.rows[0]).toEqual({ pages: 2, review: 'pending' })
  })

  it('scan que chega para prova arquivada fica parado em revisão, sem ler nem gravar', async () => {
    const before = await resultsSnapshot()
    const { processLocalScan } = await import('@/lib/scan-ingest/localScanProcessor')
    const result = await processLocalScan({ uploadId: 302, examId: EXAM, attemptId: 601 })
    expect(result).toMatchObject({ processedPages: 0, reviewPages: 1, archived: true })
    expect(storage.download).not.toHaveBeenCalled()
    const page = await pg.query(`select status, exception_code from exam_scan_pages where id = 402`)
    expect(page.rows[0]).toEqual({ status: 'needs_review', exception_code: 'SCAN_EXAM_ARCHIVED' })
    const attempt = await pg.query(`select status from exam_scan_processing_attempts where id = 601`)
    expect(attempt.rows[0]).toEqual({ status: 'completed' })
    expect((await pg.query(`select count(*)::int as n from exam_scan_readings where page_id = 402`)).rows[0]).toEqual({ n: 0 })
    expect(await resultsSnapshot()).toBe(before)

    // Scan solto, sem aluno, pode ser descartado mesmo com a prova arquivada.
    state.email = 'c@x'
    const { DELETE } = await import('@/app/api/exams/[examId]/scans/[uploadId]/cancel/route')
    expect((await DELETE(req('DELETE'), params({ examId: String(EXAM), uploadId: '302' })))?.status).toBe(200)
    expect(await resultsSnapshot()).toBe(before)
  })

  it('transcrição por OCR não entra na fila nem grava em prova arquivada', async () => {
    const before = await resultsSnapshot()
    const queue = await import('@/lib/scan-ingest/transcriptionQueue')
    expect(await queue.queueDiscursiveTranscriptions({ examId: EXAM, requestedBy: 1, correctionId: 101 })).toEqual({ queued: 0, skipped: 0, unavailable: 0 })
    expect((await pg.query(`select count(*)::int as n from generation_jobs`)).rows[0]).toEqual({ n: 0 })

    expect(await queue.executeDiscursiveTranscriptionJob({ examId: EXAM, pageId: 403, questionNumber: 3, requestedBy: 1 })).toEqual({ skipped: true, archived: true })
    expect(await queue.executeDiscursivePageTranscriptionJob({ examId: EXAM, pageId: 403, questionNumbers: [3], requestedBy: 1 })).toMatchObject({ skipped: true, archived: true })
    expect(storage.download).not.toHaveBeenCalled()
    expect((await pg.query(`select exception_code from exam_scan_readings where id = 502`)).rows[0]).toEqual({ exception_code: 'SCAN_EXAM_ARCHIVED' })
    expect(await resultsSnapshot()).toBe(before)
  })

  it('congelar o roster de prova arquivada é recusado', async () => {
    const { snapshotSheetAssignments, SheetAssignmentsSnapshotError } = await import('@/lib/scan-sheets/sheetAssignments')
    const before = await resultsSnapshot()
    const attempt = snapshotSheetAssignments({
      examId: EXAM,
      exam: { examKind: 'prova', status: 'aprovado', classroomCourseId: 'C1', generationPayload: payload, archivedAt: new Date() },
      currentUserId: 1,
      googleAccessToken: 'token',
    })
    await expect(attempt).rejects.toBeInstanceOf(SheetAssignmentsSnapshotError)
    await expect(attempt).rejects.toMatchObject({ status: 409, code: 'exam_archived' })
    expect(await resultsSnapshot()).toBe(before)
  })

  it('pontuação não muda nota gravada; só completa quem não tinha', async () => {
    const { scoreExamCorrections } = await import('@/lib/scoring/scoreCorrections')
    const result = await scoreExamCorrections(EXAM)
    expect(result).toMatchObject({ scored: 1, frozen: true })
    const rows = await pg.query<{ id: number; score_result: unknown }>(`select id, score_result from exam_corrections order by id`)
    const byId = Object.fromEntries(rows.rows.map((row) => [row.id, row.score_result]))
    expect(byId[101]).toEqual(recordedScore)
    expect(byId[102]).toMatchObject({ method: 'percentual' })
    expect(byId[103]).toBeNull()

    // Recalcular tudo só com pedido explícito (script com INCLUDE_ARCHIVED=true).
    const forced = await scoreExamCorrections(EXAM, { includeArchived: true })
    expect(forced).toMatchObject({ scored: 2 })
    expect(forced).not.toHaveProperty('frozen')
    const recalculated = await pg.query(`select score_result from exam_corrections where id = 101`)
    expect(recalculated.rows[0]).not.toEqual({ score_result: recordedScore })
  })

  it('restaurada a prova, as mesmas telas voltam a funcionar', async () => {
    await pg.exec(`update generated_exams set archived_at = null, archived_by = null, archive_reason = null where id = ${EXAM}`)
    state.email = 'c@x'
    const { PATCH } = await import('@/app/api/exams/[examId]/scan-readings/[readingId]/review/route')
    const response = await PATCH(req('PATCH', { decision: 'accepted', confirmedLetter: 'B' }), params({ examId: String(EXAM), readingId: '501' }))
    expect(response?.status).toBe(200)
    const ana = await pg.query<{ answers: Array<{ questionNumber: number; transcribedAnswer: string }> }>(`select answers from exam_corrections where id = 101`)
    expect(ana.rows[0]!.answers.find((item) => item.questionNumber === 1)?.transcribedAnswer).toBe('B')
  })
})
