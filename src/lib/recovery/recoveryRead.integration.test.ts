// Rotas de leitura da recuperação (issue #54): somente leitura, por chave de
// integração. Contra Postgres real em memória (PGlite). O essencial do teste é
// que as consultas retornam os totais certos E não gravam nada no banco.

import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createTestDb, pgliteInstalled } from '@/test/pgliteDb'

const state: { db?: unknown } = {}
vi.mock('@/db/client', () => ({ get db() { return state.db } }))
vi.mock('@/lib/docs/generateExamDocs', () => ({ generateExamDocs: vi.fn() }))
vi.mock('@/lib/curriculum/bnccDescriptions', () => ({ enrichBnccDescriptions: async <T,>(skills: T[]) => skills }))

describe.skipIf(!pgliteInstalled())('leitura da recuperação por integração (Postgres real)', { timeout: 30_000 }, () => {
  let pg: import('@electric-sql/pglite').PGlite
  let read: typeof import('./recoveryRead')

  beforeAll(async () => {
    const created = await createTestDb()
    pg = created.pg
    await pg.exec(`insert into users (id, name, email, role) values (2, 'Prof', 'p@x', 'professor')`)
    state.db = created.db

    // Provas de recuperação (exam_kind 'recuperacao'), status aprovado.
    await pg.exec(`insert into generated_exams (id, created_by, segment, grade_year, academic_year, subject, bimester, question_count, objective_count, discursive_count, exam_kind, status, generation_payload, assigned_to)
      values
        (30, 2, 'anos-finais', 7, 2026, 'Matemática', null, 5, 5, 0, 'recuperacao', 'aprovado', '{"questions":[]}', 2),
        (31, 2, 'anos-finais', 7, 2026, 'Matemática', null, 5, 5, 0, 'recuperacao', 'aprovado', '{"questions":[]}', 2)`)

    // Lote 1: 7º A · Matemática · 2º semestre · aprovado.
    await pg.query(`insert into recovery_rounds (id, classroom_course_id, class_label, academic_year, segment, grade_year, subject, bimester, semester, status, created_by)
      values (1, 'C1', '7º A', 2026, 'anos-finais', 7, 'Matemática', null, 2, 'aprovado', 2)`)
    // Lote 2: mesmo ano, outra disciplina (para o filtro por ano e a ordenação).
    await pg.query(`insert into recovery_rounds (id, classroom_course_id, class_label, academic_year, segment, grade_year, subject, bimester, semester, status, created_by)
      values (2, 'C1', '7º A', 2026, 'anos-finais', 7, 'Português', 1, null, 'aberto', 2)`)
    // Lote 3: outro ano — não deve aparecer em 2026.
    await pg.query(`insert into recovery_rounds (id, classroom_course_id, class_label, academic_year, segment, grade_year, subject, bimester, semester, status, created_by)
      values (3, 'C1', '7º A', 2025, 'anos-finais', 7, 'Matemática', null, 2, 'aprovado', 2)`)

    // Alunos do lote 1: Ana revisada+presente, Bruno pendente, Carla sem prova.
    await pg.query(`insert into recovery_students (round_id, classroom_student_id, student_name, status, exam_id, flagged_by)
      values (1, 'S1', 'Ana', 'gerada', 30, 2), (1, 'S2', 'Bruno', 'gerada', 31, 2), (1, 'S3', 'Carla', 'sem_habilidades', null, 2)`)
    await pg.query(`insert into exam_corrections (exam_id, classroom_student_id, student_name, answers, status, attendance_status, score_result, created_by)
      values
        (30, 'S1', 'Ana', '[]', 'revisado', 'presente', '{"decimal":7.5}', 2),
        (31, 'S2', 'Bruno', '[]', 'pendente', 'presente', null, 2)`)

    read = await import('./recoveryRead')
  }, 60_000)

  it('lista os lotes do ano com turma, disciplina, período, status e contagens', async () => {
    const result = await read.readRecoveryRounds(2026)
    expect(result.anoLetivo).toBe(2026)
    expect(result.totalLotes).toBe(2)
    expect(result.lotes).toHaveLength(2)

    const lote1 = result.lotes.find((item) => item.id === 1)!
    expect(lote1).toMatchObject({
      turma: '7º A',
      disciplina: 'Matemática',
      periodo: '2º semestre',
      status: 'aprovado',
      total: 2,      // Ana e Bruno têm prova; Carla (sem_habilidades) não conta.
      revisados: 1,  // Ana: revisado + presente + nota válida.
      pendentes: 1,  // Bruno.
    })

    // Ordenação e ausência do lote de 2025.
    expect(result.lotes.map((item) => item.disciplina)).toEqual(['Matemática', 'Português'])
    expect(result.lotes.some((item) => item.id === 3)).toBe(false)
  })

  it('lista as provas de um lote com aluno, status, presença e nota (0–10) quando revisada', async () => {
    const result = await read.readRecoveryRoundExams(1)
    expect(result.lote).toMatchObject({ id: 1, turma: '7º A', disciplina: 'Matemática', periodo: '2º semestre', status: 'aprovado' })
    expect(result.totalAlunos).toBe(3)

    const ana = result.alunos.find((item) => item.alunoGoogleId === 'S1')!
    expect(ana).toMatchObject({ aluno: 'Ana', status: 'revisado', presenca: 'presente', nota: 7.5 })

    const bruno = result.alunos.find((item) => item.alunoGoogleId === 'S2')!
    expect(bruno).toMatchObject({ aluno: 'Bruno', status: 'pendente', presenca: 'presente', nota: null })

    const carla = result.alunos.find((item) => item.alunoGoogleId === 'S3')!
    expect(carla).toMatchObject({ aluno: 'Carla', status: null, presenca: null, nota: null })
  })

  it('não altera o banco — em especial não marca o lote nem as provas como impresso', async () => {
    await read.readRecoveryRounds(2026)
    await read.readRecoveryRoundExams(1)

    const round = await pg.query<{ status: string; printed_at: unknown; printed_by: unknown }>(`select status, printed_at, printed_by from recovery_rounds where id = 1`)
    expect(round.rows[0]).toEqual({ status: 'aprovado', printed_at: null, printed_by: null })

    const exams = await pg.query<{ status: string }>(`select status from generated_exams where id in (30, 31) order by id`)
    expect(exams.rows).toEqual([{ status: 'aprovado' }, { status: 'aprovado' }])

    const corrections = await pg.query<{ n: number }>(`select count(*)::int as n from exam_corrections where exam_id in (30, 31)`)
    expect(corrections.rows[0]).toEqual({ n: 2 })
  })

  it('retorna erro 404 para lote inexistente', async () => {
    await expect(read.readRecoveryRoundExams(9999)).rejects.toMatchObject({ status: 404 })
  })
})
