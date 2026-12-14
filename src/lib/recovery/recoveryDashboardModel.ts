// Painel da recuperação (01/12/2026): regras puras, usadas no servidor (montar
// as linhas) e no navegador (filtrar e somar sem nova consulta). Sem acesso a
// banco aqui — o carregamento fica em ./recoveryDashboard.ts.
//
// Unidades:
// - aluno: aluno distinto (id do Classroom), independente de quantos lotes;
// - recuperação: par aluno × disciplina. O mesmo aluno em dois lotes da mesma
//   disciplina (ex.: 4º bimestre e 2º semestre) conta uma vez só.
// AEE é uma situação do aluno: se ele aparece como AEE em qualquer lote, conta
// como AEE em todas as recuperações dele.

import type { RecoveryRoundStatus } from '@/db/schema'

export type RecoveryAeeSituation = 'aee' | 'comum' | 'verificar'
export type RecoverySegment = 'anos-iniciais' | 'anos-finais' | 'ensino-medio'

/** Uma linha por aluno marcado em um lote (removidos já ficam de fora). Sem nome nem e-mail. */
export type RecoveryDashboardEntry = {
  /** Índice anônimo do aluno, estável só dentro de uma resposta. */
  student: number
  roundId: number
  roundStatus: RecoveryRoundStatus
  createdBy: number
  segment: RecoverySegment
  gradeYear: number
  academicYear: number
  bimester: number | null
  semester: number | null
  /** Disciplina como gravada no lote (é o valor que o filtro compara). */
  subject: string
  /** Disciplina para agrupar no gráfico ("Português" e "Língua Portuguesa" juntos). */
  subjectLabel: string
  salaKey: string
  salaLabel: string
  aee: RecoveryAeeSituation
  /** Marcado, mas sem habilidade abaixo de 60%: não faz prova e não entra na contagem. */
  withoutSkills: boolean
}

export type RecoveryPeriodFilters = { year?: string; bimester?: string; semester?: string }
export type RecoveryDashboardFilters = RecoveryPeriodFilters & {
  segment?: string; grade?: string
  subject?: string; status?: string; owner?: string; aee?: string
}

export type AeeSplit = Record<RecoveryAeeSituation, number> & { total: number }

const SEGMENT_ORDER: Record<RecoverySegment, number> = { 'anos-iniciais': 1, 'anos-finais': 2, 'ensino-medio': 3 }
const UNKNOWN_SALA = 'z'

// ---------------------------------------------------------------------------
// Sala
// ---------------------------------------------------------------------------

/**
 * Letra da turma no nome do Classroom. Os nomes variam muito ("Artes - 6º Ano A
 * - 26 · 6º Ano A - 26", "Geografia · 6ºB", "Artes · 7 B", "História · A",
 * "Ciências · 6º ano EF · 8382…"), então só aceita a letra junto da série do
 * próprio lote, ou uma parte do nome que seja só a letra. Sem letra → null.
 */
export function classLetterFromLabel(classLabel: string, gradeYear: number): string | null {
  const parts = classLabel.split('·').map(part => part.trim())
  for (const part of parts) {
    const standalone = /^(?:turma\s+)?([A-D])$/i.exec(part)
    if (standalone) return standalone[1].toUpperCase()
  }
  const pattern = /(?:^|[^\p{L}\d])(\d{1,2})\s*[º°ª]?\s*(?:[Aa]no|[Ss][ée]rie)?\s*([A-D])(?!\p{L})/gu
  for (const match of classLabel.matchAll(pattern)) {
    if (Number(match[1]) === gradeYear) return match[2]
  }
  return null
}

function gradeScope(entry: { academicYear: number; segment: RecoverySegment; gradeYear: number }) {
  return `${entry.academicYear}:${entry.segment}:${entry.gradeYear}`
}

export function salaLabel(segment: RecoverySegment, gradeYear: number, letter: string | null, unknown = false) {
  const base = `${gradeYear}º ano${segment === 'ensino-medio' ? ' EM' : ''}`
  if (unknown) return `${base} · turma não identificada`
  return letter ? `${base} ${letter}` : base
}

function salaKey(segment: RecoverySegment, gradeYear: number, letter: string | null, unknown = false) {
  return `${SEGMENT_ORDER[segment]}:${String(gradeYear).padStart(2, '0')}:${unknown ? UNKNOWN_SALA : letter ?? ''}`
}

// ---------------------------------------------------------------------------
// Montagem das linhas (servidor)
// ---------------------------------------------------------------------------

export type RecoveryDashboardSourceRow = {
  roundId: number
  roundStatus: RecoveryRoundStatus
  createdBy: number
  classLabel: string
  segment: RecoverySegment
  gradeYear: number
  academicYear: number
  bimester: number | null
  semester: number | null
  subject: string
  classroomStudentId: string
  studentStatus: string
  hasAeeAdaptation: boolean
}

/** Letra da turma do aluno vinda de outra fonte (as provas regulares que ele fez em turmas com letra no nome). */
export type RecoverySalaHint = { classroomStudentId: string; academicYear: number; segment: RecoverySegment; gradeYear: number; letter: string }

export function subjectGroupLabel(subject: string) {
  const normalized = subject.normalize('NFD').replace(/\p{M}/gu, '').trim().toLocaleLowerCase('pt-BR')
  return normalized === 'portugues' || normalized === 'lingua portuguesa' ? 'Língua Portuguesa' : subject.trim()
}

/**
 * Transforma as linhas do banco nas linhas do painel. A sala de cada aluno vem
 * da letra no nome do lote; quando o nome não traz a letra, usa a letra que o
 * mesmo aluno tem em outro lote da mesma série e, por último, a das turmas das
 * provas regulares dele (`hints`). Série em que nenhuma fonte traz letra é
 * tratada como turma única ("9º ano").
 */
export function buildRecoveryDashboardEntries(rows: RecoveryDashboardSourceRow[], aeeByStudent: Map<string, RecoveryAeeSituation>, hints: RecoverySalaHint[] = []): RecoveryDashboardEntry[] {
  const active = rows.filter(row => row.studentStatus !== 'removido')
  const letters = active.map(row => classLetterFromLabel(row.classLabel, row.gradeYear))

  const gradesWithLetters = new Set<string>()
  const count = (target: Map<string, Map<string, number>>, student: { classroomStudentId: string; academicYear: number; segment: RecoverySegment; gradeYear: number }, letter: string) => {
    gradesWithLetters.add(gradeScope(student))
    const key = `${student.classroomStudentId}|${gradeScope(student)}`
    const counts = target.get(key) ?? new Map<string, number>()
    counts.set(letter, (counts.get(letter) ?? 0) + 1)
    target.set(key, counts)
  }
  const fromRounds = new Map<string, Map<string, number>>()
  const fromHints = new Map<string, Map<string, number>>()
  active.forEach((row, index) => { if (letters[index]) count(fromRounds, row, letters[index]) })
  hints.forEach(hint => count(fromHints, hint, hint.letter))
  const mostFrequent = (counts?: Map<string, number>) => counts
    ? [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0] : null
  const studentLetter = (row: RecoveryDashboardSourceRow) => {
    const key = `${row.classroomStudentId}|${gradeScope(row)}`
    return mostFrequent(fromRounds.get(key)) ?? mostFrequent(fromHints.get(key))
  }

  // AEE vale para o aluno inteiro: adaptação em qualquer lote já confirma.
  const adapted = new Set(active.filter(row => row.hasAeeAdaptation).map(row => row.classroomStudentId))
  const anonymous = new Map<string, number>()

  return active.map((row, index) => {
    const letter = letters[index] ?? studentLetter(row)
    const unknown = !letter && gradesWithLetters.has(gradeScope(row))
    if (!anonymous.has(row.classroomStudentId)) anonymous.set(row.classroomStudentId, anonymous.size + 1)
    return {
      student: anonymous.get(row.classroomStudentId)!,
      roundId: row.roundId,
      roundStatus: row.roundStatus,
      createdBy: row.createdBy,
      segment: row.segment,
      gradeYear: row.gradeYear,
      academicYear: row.academicYear,
      bimester: row.bimester,
      semester: row.semester,
      subject: row.subject,
      subjectLabel: subjectGroupLabel(row.subject),
      salaKey: salaKey(row.segment, row.gradeYear, letter, unknown),
      salaLabel: salaLabel(row.segment, row.gradeYear, letter, unknown),
      aee: adapted.has(row.classroomStudentId) ? 'aee' : aeeByStudent.get(row.classroomStudentId) ?? 'verificar',
      withoutSkills: row.studentStatus === 'sem_habilidades',
    }
  })
}

// ---------------------------------------------------------------------------
// Filtros e somas (navegador)
// ---------------------------------------------------------------------------

export function entryPeriod(entry: Pick<RecoveryDashboardEntry, 'bimester' | 'semester'>) {
  return entry.bimester ? `b${entry.bimester}` : entry.semester ? `s${entry.semester}` : 'ano'
}

const SEMESTER_BIMESTERS: Record<string, number[]> = { 1: [1, 2], 2: [3, 4] }

/**
 * Filtro de período dos lotes (barra de cima, as três abas). Bimestre: só os
 * lotes daquele bimestre. Semestre: os lotes do semestre e os dos bimestres
 * dele (2º semestre = 3º e 4º bimestres). Lote do ano todo só aparece sem
 * filtro de bimestre/semestre.
 */
export function matchesRecoveryPeriod(item: { academicYear: number; bimester: number | null; semester: number | null }, filters: RecoveryPeriodFilters) {
  if (filters.year && filters.year !== String(item.academicYear)) return false
  if (filters.bimester && filters.bimester !== String(item.bimester ?? '')) return false
  if (filters.semester && item.semester !== Number(filters.semester)
    && !(item.bimester && SEMESTER_BIMESTERS[filters.semester]?.includes(item.bimester))) return false
  return true
}

/**
 * Mesmos filtros da barra de cima da tela de Recuperação. "aee" restringe a
 * alunos do AEE. `ignorePeriod` deixa de fora ano/bimestre/semestre (usado no
 * comparativo entre períodos).
 */
export function filterRecoveryEntries(entries: RecoveryDashboardEntry[], filters: RecoveryDashboardFilters, { ignorePeriod = false } = {}) {
  return entries.filter(entry =>
    (!filters.segment || filters.segment === entry.segment)
    && (!filters.grade || filters.grade === String(entry.gradeYear))
    && (ignorePeriod || matchesRecoveryPeriod(entry, filters))
    && (!filters.subject || filters.subject === entry.subject)
    && (!filters.status || filters.status === entry.roundStatus)
    && (!filters.owner || filters.owner === String(entry.createdBy))
    && (!filters.aee || entry.aee === 'aee'))
}

const emptySplit = (): AeeSplit => ({ aee: 0, comum: 0, verificar: 0, total: 0 })
const add = (split: AeeSplit, situation: RecoveryAeeSituation, amount = 1) => {
  split[situation] += amount
  split.total += amount
}

export type RecoveryDashboardSummary = {
  students: AeeSplit
  recoveries: AeeSplit
  salas: Array<{ key: string; label: string; students: AeeSplit; recoveries: number; identified: boolean }>
  subjects: Array<{ label: string; recoveries: AeeSplit }>
  /** Alunos por número de disciplinas em recuperação (1, 2, 3, 4 ou mais). */
  load: Array<{ label: string; students: AeeSplit }>
  /** Média de disciplinas em recuperação por aluno, só entre alunos com situação conhecida. */
  averageLoad: { aee: number | null; comum: number | null }
  identifiedSalas: number
  withoutSkills: number
}

export function summarizeRecoveryDashboard(entries: RecoveryDashboardEntry[]): RecoveryDashboardSummary {
  const counted = entries.filter(entry => !entry.withoutSkills)
  const withoutSkills = new Set(entries.filter(entry => entry.withoutSkills
    && !counted.some(other => other.student === entry.student && other.subjectLabel === entry.subjectLabel))
    .map(entry => `${entry.student}|${entry.subjectLabel}`)).size

  const byStudent = new Map<number, { aee: RecoveryAeeSituation; subjects: Set<string>; salaKey: string; salaLabel: string }>()
  for (const entry of counted) {
    const student = byStudent.get(entry.student) ?? { aee: entry.aee, subjects: new Set<string>(), salaKey: entry.salaKey, salaLabel: entry.salaLabel }
    student.subjects.add(entry.subjectLabel)
    // Sala identificada vence "não identificada" quando o aluno aparece nas duas.
    if (student.salaKey.endsWith(`:${UNKNOWN_SALA}`) && !entry.salaKey.endsWith(`:${UNKNOWN_SALA}`)) {
      student.salaKey = entry.salaKey
      student.salaLabel = entry.salaLabel
    }
    byStudent.set(entry.student, student)
  }

  const students = emptySplit()
  const recoveries = emptySplit()
  const salas = new Map<string, { key: string; label: string; students: AeeSplit; recoveries: number; identified: boolean }>()
  const loadBuckets = ['1', '2', '3', '4 ou mais'].map(label => ({ label, students: emptySplit() }))
  const loadTotals = { aee: { students: 0, subjects: 0 }, comum: { students: 0, subjects: 0 } }
  for (const student of byStudent.values()) {
    add(students, student.aee)
    add(recoveries, student.aee, student.subjects.size)
    const sala = salas.get(student.salaKey) ?? { key: student.salaKey, label: student.salaLabel, students: emptySplit(), recoveries: 0, identified: !student.salaKey.endsWith(`:${UNKNOWN_SALA}`) }
    add(sala.students, student.aee)
    sala.recoveries += student.subjects.size
    salas.set(student.salaKey, sala)
    add(loadBuckets[Math.min(student.subjects.size, 4) - 1].students, student.aee)
    if (student.aee !== 'verificar') {
      loadTotals[student.aee].students += 1
      loadTotals[student.aee].subjects += student.subjects.size
    }
  }

  const subjects = new Map<string, AeeSplit>()
  const seenPairs = new Set<string>()
  for (const entry of counted) {
    const pair = `${entry.student}|${entry.subjectLabel}`
    if (seenPairs.has(pair)) continue
    seenPairs.add(pair)
    const split = subjects.get(entry.subjectLabel) ?? emptySplit()
    add(split, byStudent.get(entry.student)!.aee)
    subjects.set(entry.subjectLabel, split)
  }

  const average = (situation: 'aee' | 'comum') => loadTotals[situation].students
    ? loadTotals[situation].subjects / loadTotals[situation].students : null
  const salaList = [...salas.values()].sort((a, b) => a.key.localeCompare(b.key, 'pt-BR'))

  return {
    students,
    recoveries,
    salas: salaList,
    subjects: [...subjects.entries()].map(([label, split]) => ({ label, recoveries: split }))
      .sort((a, b) => b.recoveries.total - a.recoveries.total || b.recoveries.aee - a.recoveries.aee || a.label.localeCompare(b.label, 'pt-BR')),
    load: loadBuckets,
    averageLoad: { aee: average('aee'), comum: average('comum') },
    identifiedSalas: salaList.filter(sala => sala.identified).length,
    withoutSkills,
  }
}

const PERIOD_ORDER: Record<string, number> = { b1: 1, b2: 2, s1: 2.5, b3: 3, b4: 4, s2: 4.5, ano: 5 }

export type RecoveryComparisonPeriod = { bimester?: string; semester?: string; label: string }

/**
 * Período do comparativo ano a ano: o bimestre ou o semestre escolhido nos
 * filtros; sem escolha, o semestre do lote mais recente (4º bimestre → 2º
 * semestre). Sem semestre nenhum (só lotes do ano todo), compara o ano inteiro.
 */
export function comparisonPeriod(entries: RecoveryDashboardEntry[], filters: RecoveryPeriodFilters): RecoveryComparisonPeriod {
  if (filters.bimester) return { bimester: filters.bimester, label: `${filters.bimester}º bimestre` }
  if (filters.semester) return { semester: filters.semester, label: `${filters.semester}º semestre` }
  const [latest] = [...entries].sort((a, b) => b.academicYear - a.academicYear || PERIOD_ORDER[entryPeriod(b)] - PERIOD_ORDER[entryPeriod(a)])
  const semester = latest?.semester ?? (latest?.bimester ? Math.ceil(latest.bimester / 2) : null)
  return semester ? { semester: String(semester), label: `${semester}º semestre` } : { label: 'Ano todo' }
}

export type RecoveryYearRow = { key: string; label: string; academicYear: number; students: AeeSplit; recoveries: AeeSplit }

/** Comparativo ano a ano: o mesmo período em cada ano letivo, do mais antigo ao mais recente. */
export function summarizeRecoveryYears(entries: RecoveryDashboardEntry[], period: RecoveryComparisonPeriod): RecoveryYearRow[] {
  const years = [...new Set(entries.map(entry => entry.academicYear))].sort((a, b) => a - b)
  return years.map(year => {
    const summary = summarizeRecoveryDashboard(entries.filter(entry => entry.academicYear === year
      && matchesRecoveryPeriod(entry, { bimester: period.bimester, semester: period.semester })))
    const label = period.bimester || period.semester ? `${period.label} de ${year}` : `Ano letivo ${year}`
    return { key: String(year), label, academicYear: year, students: summary.students, recoveries: summary.recoveries }
  }).filter(row => row.students.total > 0)
}

/** Ano letivo mais recente com lote: é o padrão do filtro de ano. */
export function latestAcademicYear(items: Array<{ academicYear: number }>) {
  return items.length ? String(Math.max(...items.map(item => item.academicYear))) : ''
}
