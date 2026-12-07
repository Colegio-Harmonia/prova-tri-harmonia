// Emissor da nota de recuperação Prova TRI → Harmohub (issue #77).
//
// A correção grava a nota (0–10) em `exam_corrections.score_result`, mas nada
// enviava essa nota para o Harmohub. Este módulo monta as notas a partir dos
// lotes de recuperação, dos alunos marcados e das correções, e envia tudo de
// uma vez para `POST /api/boletim/integracao/recuperacao` do Harmohub.
//
// IMPORTANTE: o receptor apaga e reinsere o ano inteiro a cada envio, então
// jamais enviamos lote a lote — sempre o ano completo numa única chamada.

// ---------------------------------------------------------------------------
// Semestre da recuperação de "ano todo" (`bimester` e `semester` nulos no
// lote). Hoje (07/12/2026) só existe recuperação do 2º semestre, então todo
// lote "ano todo" vai para o 2º semestre — explícito, sem inventar data.
// Quando o 1º semestre passar a existir, a regra correta entra aqui: o
// semestre sai da data de aplicação do lote (junho → 1º, dezembro → 2º), não
// de um valor fixo. Para mandar os dois semestres, vire `[1, 2]`: o payload
// passa a emitir duas notas por aluno (uma por semestre) via
// `semestersForRound`, sem duplicar peso por acidente.
// ---------------------------------------------------------------------------
export const YEAR_ROUND_RECOVERY_SEMESTERS: readonly number[] = [2]

export type RoundForHarmohub = {
  id: number
  classroomCourseId: string
  classLabel: string
  subject: string
  bimester: number | null
  semester: number | null
}

export type StudentForHarmohub = {
  roundId: number
  classroomStudentId: string
  studentName: string
  examId: number | null
}

export type CorrectionForHarmohub = {
  examId: number
  classroomStudentId: string | null
  status: 'pendente' | 'revisado'
  attendanceStatus: 'presente' | 'ausente'
  scoreResult: unknown
  updatedAt: Date | null
}

export type HarmohubRecoveryNota = {
  classroomCourseId: string
  alunoGoogleId: string
  alunoNome: string
  disciplina: string
  semestre: 1 | 2
  nota: number
  provaTriExamId: number
  provaTriLoteId: number
  corrigidaEm: string | null
}

export type LoteResumo = {
  loteId: number
  classLabel: string
  disciplina: string
  total: number
  enviados: number
  pendentes: number
}

export type HarmohubRecoveryPayload = {
  anoLetivo: number
  notas: HarmohubRecoveryNota[]
}

/** 0–10 com 2 casas, na mesma escala gravada em `score_result` (percentual.decimal ou tri.percentual.decimal). */
export function scoreToDecimal(scoreResult: unknown): number | null {
  if (!scoreResult || typeof scoreResult !== 'object') return null
  const score = scoreResult as { method?: unknown; decimal?: unknown; percentual?: { decimal?: unknown } }
  const raw = score.method === 'tri' ? score.percentual?.decimal : score.decimal
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null
  if (raw < 0 || raw > 10) return null
  return Math.round(raw * 100) / 100
}

/**
 * Semestre(s) do boletim que recebem a nota de um lote:
 *   - bimestre 1–2 → 1; bimestre 3–4 → 2;
 *   - `semester` 1 ou 2 (bimester nulo) → esse semestre;
 *   - os dois nulos ("ano todo") → `YEAR_ROUND_RECOVERY_SEMESTERS`.
 */
export function semestersForRound(round: Pick<RoundForHarmohub, 'bimester' | 'semester'>): number[] {
  if (round.bimester != null) return [round.bimester <= 2 ? 1 : 2]
  if (round.semester != null) return [round.semester]
  return [...YEAR_ROUND_RECOVERY_SEMESTERS]
}

/**
 * Monta as notas e o resumo do que sobrou. Regra pura (sem banco, sem rede):
 * só entra aluno com correção em status `revisado`, presença `presente` e nota
 * 0–10. Correção aberta (ou ausente) fica de fora e conta em `resumo.pendentes`.
 */
export function assembleHarmohubNotas(input: {
  rounds: RoundForHarmohub[]
  students: StudentForHarmohub[]
  corrections: CorrectionForHarmohub[]
}): { notas: HarmohubRecoveryNota[]; resumo: LoteResumo[] } {
  // Uma correção elegível por prova E aluno: a mais recente revisada + presente
  // + com nota válida. A chave inclui o classroomStudentId porque uma mesma
  // prova pode ter correção de vários alunos (a importação traz a turma inteira)
  // e, chaveando só pelo examId, todos receberiam a nota do aluno mais recente.
  const eligibleByExamAndStudent = new Map<string, CorrectionForHarmohub>()
  const correctionKey = (examId: number, classroomStudentId: string | null) =>
    `${examId}:${classroomStudentId ?? ''}`
  for (const correction of input.corrections) {
    if (correction.status !== 'revisado' || correction.attendanceStatus !== 'presente') continue
    if (scoreToDecimal(correction.scoreResult) == null) continue
    const key = correctionKey(correction.examId, correction.classroomStudentId)
    const previous = eligibleByExamAndStudent.get(key)
    const currentTime = correction.updatedAt?.getTime() ?? 0
    const previousTime = previous?.updatedAt?.getTime() ?? 0
    if (!previous || currentTime >= previousTime) eligibleByExamAndStudent.set(key, correction)
  }

  const studentsByRound = new Map<number, StudentForHarmohub[]>()
  for (const student of input.students) {
    const list = studentsByRound.get(student.roundId) ?? []
    list.push(student)
    studentsByRound.set(student.roundId, list)
  }

  const notas: HarmohubRecoveryNota[] = []
  const resumo: LoteResumo[] = []

  for (const round of input.rounds) {
    const students = studentsByRound.get(round.id) ?? []
    let total = 0
    let enviados = 0

    for (const student of students) {
      if (student.examId == null) continue
      total++
      const correction = eligibleByExamAndStudent.get(correctionKey(student.examId, student.classroomStudentId))
      if (!correction) continue
      const nota = scoreToDecimal(correction.scoreResult)
      if (nota == null) continue

      for (const semestre of semestersForRound(round)) {
        notas.push({
          classroomCourseId: round.classroomCourseId,
          alunoGoogleId: student.classroomStudentId,
          alunoNome: student.studentName,
          disciplina: round.subject,
          semestre: semestre as 1 | 2,
          nota,
          provaTriExamId: student.examId,
          provaTriLoteId: round.id,
          corrigidaEm: correction.updatedAt?.toISOString() ?? null,
        })
      }
      enviados++
    }

    resumo.push({
      loteId: round.id,
      classLabel: round.classLabel,
      disciplina: round.subject,
      total,
      enviados,
      pendentes: total - enviados,
    })
  }

  return { notas, resumo }
}

export type HarmohubPostResult = { ok: boolean; status: number; body: string }

/** Envia o payload ao receptor do Harmohub. Nunca registra o token em log. */
export async function postRecoveryNotesToHarmohub(
  payload: HarmohubRecoveryPayload,
  deps: { baseUrl: string; token: string; fetchFn?: typeof fetch },
): Promise<HarmohubPostResult> {
  const fetchFn = deps.fetchFn ?? fetch
  const response = await fetchFn(`${deps.baseUrl}/api/boletim/integracao/recuperacao`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${deps.token}`,
    },
    body: JSON.stringify(payload),
  })
  const body = (await response.text().catch(() => '')).slice(0, 2000)
  return { ok: response.ok, status: response.status, body }
}
