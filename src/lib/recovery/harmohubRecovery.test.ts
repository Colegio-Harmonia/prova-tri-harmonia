import { describe, expect, it, vi } from 'vitest'
import {
  assembleHarmohubNotas,
  postRecoveryNotesToHarmohub,
  scoreToDecimal,
  semestersForRound,
  type CorrectionForHarmohub,
  type RoundForHarmohub,
  type StudentForHarmohub,
} from './harmohubRecovery'

const round = (id: number, over: Partial<RoundForHarmohub> = {}): RoundForHarmohub => ({
  id,
  classroomCourseId: `course-${id}`,
  classLabel: '9º Ano A',
  subject: 'Matemática',
  bimester: 4,
  semester: null,
  ...over,
})

const student = (roundId: number, examId: number, over: Partial<StudentForHarmohub> = {}): StudentForHarmohub => ({
  roundId,
  classroomStudentId: `student-${examId}`,
  studentName: `Aluno ${examId}`,
  examId,
  ...over,
})

const revisado = (examId: number, decimal: number, over: Partial<CorrectionForHarmohub> = {}): CorrectionForHarmohub => ({
  examId,
  classroomStudentId: `student-${examId}`,
  status: 'revisado',
  attendanceStatus: 'presente',
  scoreResult: { method: 'percentual', decimal, percent: decimal * 10 },
  updatedAt: new Date('2026-12-07T12:00:00Z'),
  ...over,
})

describe('semestersForRound', () => {
  it('mapeia bimestre para semestre (1–2 → 1; 3–4 → 2)', () => {
    expect(semestersForRound({ bimester: 1, semester: null })).toEqual([1])
    expect(semestersForRound({ bimester: 2, semester: null })).toEqual([1])
    expect(semestersForRound({ bimester: 3, semester: null })).toEqual([2])
    expect(semestersForRound({ bimester: 4, semester: null })).toEqual([2])
  })

  it('usa o semestre do lote quando bimester é nulo', () => {
    expect(semestersForRound({ bimester: null, semester: 1 })).toEqual([1])
    expect(semestersForRound({ bimester: null, semester: 2 })).toEqual([2])
  })

  it('recuperação "ano todo" cai no default (2º semestre) do ponto único de decisão', () => {
    expect(semestersForRound({ bimester: null, semester: null })).toEqual([2])
  })
})

describe('scoreToDecimal', () => {
  it('lê decimal no método percentual', () => {
    expect(scoreToDecimal({ method: 'percentual', decimal: 6.25, percent: 62.5 })).toBe(6.25)
  })

  it('lê percentual.decimal no método TRI', () => {
    expect(scoreToDecimal({ method: 'tri', percentual: { decimal: 7.5, percent: 75 } })).toBe(7.5)
  })

  it('rejeita valores fora de 0–10 ou ausentes', () => {
    expect(scoreToDecimal(null)).toBeNull()
    expect(scoreToDecimal({ method: 'percentual' })).toBeNull()
    expect(scoreToDecimal({ method: 'percentual', decimal: 12 })).toBeNull()
    expect(scoreToDecimal({ method: 'percentual', decimal: -1 })).toBeNull()
  })
})

describe('assembleHarmohubNotas', () => {
  it('envia o ano completo com mais de um lote numa única lista', () => {
    const rounds = [
      round(1, { classLabel: '9º Ano A', subject: 'Matemática', bimester: 4 }),
      round(2, { classLabel: '9º Ano B', subject: 'Português', bimester: 3 }),
    ]
    const students = [student(1, 101), student(2, 201)]
    const corrections = [revisado(101, 7), revisado(201, 5.5)]

    const { notas, resumo } = assembleHarmohubNotas({ rounds, students, corrections })

    expect(notas).toHaveLength(2)
    expect(notas.map((n) => n.provaTriLoteId).sort()).toEqual([1, 2])
    expect(notas.map((n) => n.disciplina).sort()).toEqual(['Matemática', 'Português'])
    expect(resumo).toHaveLength(2)
    expect(resumo.every((lote) => lote.pendentes === 0)).toBe(true)
  })

  it('deixa correção não revisada de fora e conta em pendentes', () => {
    const rounds = [round(1, { bimester: 4 })]
    const students = [student(1, 101), student(1, 102), student(1, 103)]
    const corrections: CorrectionForHarmohub[] = [
      revisado(101, 7),
      { examId: 102, classroomStudentId: 'student-102', status: 'pendente', attendanceStatus: 'presente', scoreResult: null, updatedAt: null },
      revisado(103, 8, { attendanceStatus: 'ausente' }),
    ]

    const { notas, resumo } = assembleHarmohubNotas({ rounds, students, corrections })

    expect(notas).toHaveLength(1)
    expect(notas[0].provaTriExamId).toBe(101)
    expect(resumo).toHaveLength(1)
    expect(resumo[0]).toMatchObject({ loteId: 1, total: 3, enviados: 1, pendentes: 2 })
  })

  it('correção "ano todo" gera uma nota no semestre default, sem duplicar', () => {
    const rounds = [round(1, { bimester: null, semester: null })]
    const students = [student(1, 101)]
    const corrections = [revisado(101, 6)]

    const { notas } = assembleHarmohubNotas({ rounds, students, corrections })

    expect(notas).toHaveLength(1)
    expect(notas[0].semestre).toBe(2)
  })

  it('não emite nota para aluno sem prova gerada', () => {
    const rounds = [round(1)]
    const students = [{ roundId: 1, classroomStudentId: 'x', studentName: 'Sem prova', examId: null }]
    const { notas, resumo } = assembleHarmohubNotas({ rounds, students, corrections: [] })

    expect(notas).toHaveLength(0)
    expect(resumo[0]).toMatchObject({ total: 0, enviados: 0, pendentes: 0 })
  })

  it('mesma prova, dois alunos: cada um recebe a própria nota (casa por prova E aluno)', () => {
    const rounds = [round(1, { bimester: 4 })]
    const students = [
      student(1, 101, { classroomStudentId: 's-aluno-a', studentName: 'Aluno A' }),
      student(1, 101, { classroomStudentId: 's-aluno-b', studentName: 'Aluno B' }),
    ]
    const corrections = [
      revisado(101, 4, { classroomStudentId: 's-aluno-a' }),
      revisado(101, 8, { classroomStudentId: 's-aluno-b' }),
    ]

    const { notas, resumo } = assembleHarmohubNotas({ rounds, students, corrections })

    expect(notas).toHaveLength(2)
    const notaPorNome = Object.fromEntries(notas.map((n) => [n.alunoNome, n.nota]))
    expect(notaPorNome).toEqual({ 'Aluno A': 4, 'Aluno B': 8 })
    expect(resumo[0]).toMatchObject({ loteId: 1, total: 2, enviados: 2, pendentes: 0 })
  })
})

describe('postRecoveryNotesToHarmohub', () => {
  it('posta o payload completo com o token no header Authorization', async () => {
    const fetchFn = vi.fn(async () => new Response('{"ok":true}', { status: 200 }))
    const payload = {
      anoLetivo: 2026,
      notas: [
        {
          classroomCourseId: 'course-1',
          alunoGoogleId: 'student-1',
          alunoNome: 'Aluno 1',
          disciplina: 'Matemática',
          semestre: 2 as const,
          nota: 7,
          provaTriExamId: 101,
          provaTriLoteId: 1,
          corrigidaEm: '2026-12-07T12:00:00.000Z',
        },
      ],
    }

    const result = await postRecoveryNotesToHarmohub(payload, {
      baseUrl: 'https://hub.colegioharmonia.com.br',
      token: 'secret-token',
      fetchFn,
    })

    expect(result.ok).toBe(true)
    expect(fetchFn).toHaveBeenCalledOnce()
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://hub.colegioharmonia.com.br/api/boletim/integracao/recuperacao')
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer secret-token',
      'Content-Type': 'application/json',
    })
    expect(JSON.parse(init.body as string)).toEqual(payload)
  })

  it('propaga a recusa do Harmohub sem vazar o token', async () => {
    const fetchFn = vi.fn(async () => new Response('{"error":"nota inválida"}', { status: 400 }))
    const result = await postRecoveryNotesToHarmohub({ anoLetivo: 2026, notas: [] }, {
      baseUrl: 'https://hub.colegioharmonia.com.br',
      token: 'secret-token',
      fetchFn,
    })

    expect(result.ok).toBe(false)
    expect(result.status).toBe(400)
    expect(result.body).toContain('nota inválida')
    expect(result.body).not.toContain('secret-token')
  })
})
