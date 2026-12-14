import { describe, expect, it } from 'vitest'
import {
  buildRecoveryDashboardEntries, classLetterFromLabel, filterRecoveryEntries, latestAcademicYear, matchesRecoveryPeriod,
  comparisonPeriod, summarizeRecoveryDashboard, summarizeRecoveryYears,
  type RecoveryAeeSituation, type RecoveryDashboardSourceRow,
} from './recoveryDashboardModel'

describe('classLetterFromLabel', () => {
  it.each([
    ['Artes - 6º Ano A - 26 · 6º Ano A - 26', 6, 'A'],
    ['Geografia · 6ºB', 6, 'B'],
    ['Matemática · 6ºAno A', 6, 'A'],
    ['Artes · 7 B', 7, 'B'],
    ['Filosofia · 8ºA', 8, 'A'],
    ['História · A', 8, 'A'],
    ['Língua Portuguesa - 4º Ano A - 26 · 4º Ano A - 26', 4, 'A'],
  ])('lê a letra de "%s"', (label, grade, letter) => {
    expect(classLetterFromLabel(label, grade)).toBe(letter)
  })

  it.each([
    ['Ciências · 6º ano EF · 838269638391', 6],
    ['Artes · 9 ano', 9],
    ['Artes · 1º ano EM · 838269020762', 1],
    ['Geografia · 2ª série', 2],
    ['Biologia - 1º Ano Ensino Médio - 26 · 1º Ano Ensino Médio - 26', 1],
    ['Tecnologia · Tecnologia', 8],
    // Letra de outra série não vale para o lote.
    ['Artes - 6º Ano A - 26', 7],
  ])('sem letra em "%s"', (label, grade) => {
    expect(classLetterFromLabel(label, grade)).toBeNull()
  })
})

let nextRound = 1
function row(student: string, overrides: Partial<RecoveryDashboardSourceRow> = {}): RecoveryDashboardSourceRow {
  return {
    roundId: nextRound++, roundStatus: 'aprovado', createdBy: 7, classLabel: 'Artes - 6º Ano A - 26',
    segment: 'anos-finais', gradeYear: 6, academicYear: 2026, bimester: null, semester: 2, subject: 'Artes',
    classroomStudentId: student, studentStatus: 'gerada', hasAeeAdaptation: false, ...overrides,
  }
}

const situations = (entries: Record<string, RecoveryAeeSituation>) => new Map(Object.entries(entries))

describe('buildRecoveryDashboardEntries', () => {
  it('usa a letra do aluno em outro lote quando o nome da turma não traz a letra', () => {
    const entries = buildRecoveryDashboardEntries([
      row('s1', { classLabel: 'Geografia · 6ºB', subject: 'Geografia' }),
      row('s1', { classLabel: 'Ciências · 6º ano EF · 838269638391', subject: 'Ciências' }),
      row('s2', { classLabel: 'Ciências · 6º ano EF · 838269638391', subject: 'Ciências' }),
    ], situations({ s1: 'comum', s2: 'comum' }))
    expect(entries.map(entry => entry.salaLabel)).toEqual(['6º ano B', '6º ano B', '6º ano · turma não identificada'])
  })

  it('usa a turma das provas regulares do aluno quando nenhum lote traz a letra', () => {
    const entries = buildRecoveryDashboardEntries([
      row('s1', { gradeYear: 8, classLabel: 'Ciências · 8º ano EF · 824197112718', subject: 'Ciências' }),
      row('s2', { gradeYear: 8, classLabel: 'Ciências · 8º ano EF · 824197112718', subject: 'Ciências' }),
    ], situations({ s1: 'comum', s2: 'comum' }), [
      { classroomStudentId: 's1', academicYear: 2026, segment: 'anos-finais', gradeYear: 8, letter: 'B' },
    ])
    expect(entries.map(entry => entry.salaLabel)).toEqual(['8º ano B', '8º ano · turma não identificada'])
  })

  it('trata série sem nenhuma letra como turma única', () => {
    const [entry] = buildRecoveryDashboardEntries([row('s1', { segment: 'ensino-medio', gradeYear: 1, classLabel: 'Artes · 1º ano EM · 838269020762' })], situations({ s1: 'comum' }))
    expect(entry.salaLabel).toBe('1º ano EM')
  })

  it('prova adaptada em qualquer lote marca o aluno como AEE em todos', () => {
    const entries = buildRecoveryDashboardEntries([
      row('s1', { hasAeeAdaptation: true }),
      row('s1', { subject: 'Geografia' }),
    ], situations({ s1: 'comum' }))
    expect(entries.map(entry => entry.aee)).toEqual(['aee', 'aee'])
  })

  it('não expõe o id do Classroom e ignora removidos', () => {
    const entries = buildRecoveryDashboardEntries([row('s1'), row('s2', { studentStatus: 'removido' })], situations({ s1: 'aee' }))
    expect(entries).toHaveLength(1)
    expect(JSON.stringify(entries)).not.toContain('s1')
    expect(entries[0].student).toBe(1)
  })

  it('situação desconhecida no Harmohub fica "a verificar"', () => {
    const [entry] = buildRecoveryDashboardEntries([row('s9')], new Map())
    expect(entry.aee).toBe('verificar')
  })
})

describe('summarizeRecoveryDashboard', () => {
  const entries = buildRecoveryDashboardEntries([
    // Aluno AEE em 3 disciplinas (Português e Língua Portuguesa contam como uma).
    row('aee1', { subject: 'Português' }),
    row('aee1', { subject: 'Língua Portuguesa', bimester: 4, semester: null }),
    row('aee1', { subject: 'Geografia' }),
    row('aee1', { subject: 'Ciências' }),
    // Dois alunos comuns, um em cada sala.
    row('c1', { subject: 'Geografia' }),
    row('c2', { subject: 'Geografia', classLabel: 'Geografia · 6ºB' }),
    // Marcado sem habilidade: não conta.
    row('c3', { subject: 'Artes', studentStatus: 'sem_habilidades' }),
  ], situations({ aee1: 'aee', c1: 'comum', c2: 'comum', c3: 'comum' }))
  const summary = summarizeRecoveryDashboard(entries)

  it('conta alunos distintos e recuperações aluno × disciplina', () => {
    expect(summary.students).toEqual({ aee: 1, comum: 2, verificar: 0, total: 3 })
    expect(summary.recoveries).toEqual({ aee: 3, comum: 2, verificar: 0, total: 5 })
    expect(summary.withoutSkills).toBe(1)
  })

  it('agrupa por sala e por disciplina', () => {
    expect(summary.salas.map(sala => [sala.label, sala.students.total, sala.recoveries])).toEqual([
      ['6º ano A', 2, 4], ['6º ano B', 1, 1],
    ])
    expect(summary.subjects[0]).toEqual({ label: 'Geografia', recoveries: { aee: 1, comum: 2, verificar: 0, total: 3 } })
    expect(summary.subjects.find(subject => subject.label === 'Língua Portuguesa')?.recoveries.total).toBe(1)
  })

  it('mede a concentração de disciplinas por aluno', () => {
    expect(summary.averageLoad).toEqual({ aee: 3, comum: 1 })
    expect(summary.load.map(bucket => bucket.students.total)).toEqual([2, 0, 1, 0])
  })

  it('aplica os filtros da barra de cima', () => {
    expect(summarizeRecoveryDashboard(filterRecoveryEntries(entries, { aee: 'sim' })).students.total).toBe(1)
    expect(summarizeRecoveryDashboard(filterRecoveryEntries(entries, { bimester: '4' })).recoveries.total).toBe(1)
    expect(summarizeRecoveryDashboard(filterRecoveryEntries(entries, { subject: 'Geografia' })).students.total).toBe(3)
  })
})

describe('períodos', () => {
  const lot = (bimester: number | null, semester: number | null, academicYear = 2026) => ({ academicYear, bimester, semester })

  it('semestre inclui os lotes dos bimestres dele; bimestre é só o próprio', () => {
    expect(matchesRecoveryPeriod(lot(null, 2), { semester: '2' })).toBe(true)
    expect(matchesRecoveryPeriod(lot(4, null), { semester: '2' })).toBe(true)
    expect(matchesRecoveryPeriod(lot(2, null), { semester: '2' })).toBe(false)
    expect(matchesRecoveryPeriod(lot(4, null), { bimester: '4' })).toBe(true)
    expect(matchesRecoveryPeriod(lot(null, 2), { bimester: '4' })).toBe(false)
    expect(matchesRecoveryPeriod(lot(null, null), { semester: '1' })).toBe(false)
    expect(matchesRecoveryPeriod(lot(null, null), {})).toBe(true)
    expect(matchesRecoveryPeriod(lot(4, null, 2025), { year: '2026' })).toBe(false)
  })

  const yearEntries = buildRecoveryDashboardEntries([
    row('a', { semester: 2 }), row('b', { semester: 2, subject: 'Geografia' }), row('a', { semester: 2, subject: 'Geografia' }),
    row('a', { bimester: 4, semester: null }),
    row('c', { academicYear: 2027, semester: 1 }),
    row('d', { academicYear: 2027, bimester: 3, semester: null }),
    row('e', { academicYear: 2025, bimester: 2, semester: null }),
  ], situations({ a: 'aee', b: 'comum', c: 'comum', d: 'aee', e: 'comum' }))

  it('sem filtro, compara o semestre do lote mais recente; bimestre/semestre do filtro mandam', () => {
    expect(comparisonPeriod(yearEntries, {})).toEqual({ semester: '2', label: '2º semestre' })
    expect(comparisonPeriod(yearEntries, { semester: '1' })).toEqual({ semester: '1', label: '1º semestre' })
    expect(comparisonPeriod(yearEntries, { bimester: '4', year: '2026' })).toEqual({ bimester: '4', label: '4º bimestre' })
    expect(comparisonPeriod([], {})).toEqual({ label: 'Ano todo' })
  })

  it('compara o mesmo período ano a ano (semestre inclui os bimestres dele)', () => {
    const summary = (period: Parameters<typeof summarizeRecoveryYears>[1]) => summarizeRecoveryYears(yearEntries, period)
      .map(year => [year.label, year.students.total, year.students.aee, year.recoveries.total])
    expect(summary({ semester: '2', label: '2º semestre' })).toEqual([
      ['2º semestre de 2026', 2, 1, 3],
      ['2º semestre de 2027', 1, 1, 1],
    ])
    expect(summary({ semester: '1', label: '1º semestre' })).toEqual([
      ['1º semestre de 2025', 1, 0, 1],
      ['1º semestre de 2027', 1, 0, 1],
    ])
    expect(summary({ label: 'Ano todo' }).map(year => year[0])).toEqual(['Ano letivo 2025', 'Ano letivo 2026', 'Ano letivo 2027'])
    expect(filterRecoveryEntries(yearEntries, { year: '2026', semester: '2' }, { ignorePeriod: true })).toHaveLength(yearEntries.length)
  })

  it('ano padrão é o mais recente com lote', () => {
    expect(latestAcademicYear([{ academicYear: 2025 }, { academicYear: 2026 }])).toBe('2026')
    expect(latestAcademicYear([])).toBe('')
  })
})
