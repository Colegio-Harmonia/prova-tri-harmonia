import { eq } from 'drizzle-orm'
import { db } from '@/db/client'
import { essaySheets, essaySubmissions } from '@/db/schema'
import { scoredCriteria, type EssayAnalysis } from './essayAnalysis'
import { effectiveMarks, type TeacherReview } from './essayGrading'
import { MARK_STYLE, type MarkCategoryKey } from './essayMarkStyles'
import { ESSAY_CRITERION_LABELS, type EssayRubric } from './essayRubric'
import type { EssayTranscription } from './essayTranscription'

export type ClassPanelRow = {
  submissionId: number
  studentName: string
  status: string
  finalGrade: number | null
  gradeReturnedAt: Date | null
  levels: Record<string, number>
  analysis: EssayAnalysis | null
  review: TeacherReview | null
  transcription: EssayTranscription | null
}

export type ClassPanel = {
  totals: { received: number; approved: number; returned: number }
  grade: { average: number | null; min: number | null; max: number | null }
  distribution: Array<{ label: string; count: number }>
  criteria: Array<{ id: string; label: string; average: number | null; max: number; percent: number | null }>
  marksByCategory: Array<{ category: MarkCategoryKey; label: string; marks: number; students: number }>
  recurring: Array<{ category: MarkCategoryKey; excerpt: string; students: number }>
  students: Array<{ submissionId: number; studentName: string; status: string; finalGrade: number | null; returned: boolean; levels: Record<string, number> }>
}

const ERROR_CATEGORIES = new Set<MarkCategoryKey>(['ortografia', 'pontuacao', 'conectivo_inadequado'])
const BANDS = [[0, 2], [2, 4], [4, 6], [6, 8], [8, 10.01]] as const

function normalizeExcerpt(value: string) {
  return value.normalize('NFC').toLocaleLowerCase('pt-BR').replace(/[.,;:!?"“”()]/g, '').trim()
}

/**
 * Painel da turma calculado só sobre correções aprovadas: o que a professora
 * confirmou, nunca a sugestão da IA ainda não revisada.
 */
export function computeClassPanel(rubric: EssayRubric, rows: ClassPanelRow[]): ClassPanel {
  const approved = rows.filter((row) => row.status === 'aprovada' && row.finalGrade !== null)
  const grades = approved.map((row) => row.finalGrade!)
  const average = (values: number[]) => (values.length ? Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10 : null)

  const criteria = scoredCriteria(rubric).map((criterion) => {
    const values = approved.map((row) => row.levels[criterion.id]).filter((value): value is number => typeof value === 'number')
    const avg = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
    const max = criterion.levels.at(-1)!
    return {
      id: criterion.id,
      label: rubric.kind === 'enem' ? `${criterion.id} · ${criterion.label}` : ESSAY_CRITERION_LABELS[criterion.id as keyof typeof ESSAY_CRITERION_LABELS]?.label ?? criterion.label,
      average: avg === null ? null : Math.round(avg * 10) / 10,
      max,
      percent: avg === null ? null : Math.round((avg / max) * 100),
    }
  })

  const categoryMarks = new Map<MarkCategoryKey, { marks: number; students: Set<number> }>()
  const recurring = new Map<string, { category: MarkCategoryKey; excerpt: string; students: Set<number> }>()
  for (const row of approved) {
    if (!row.review || !row.transcription) continue
    for (const mark of effectiveMarks(row.analysis, row.review)) {
      const category = mark.category as MarkCategoryKey
      const entry = categoryMarks.get(category) ?? { marks: 0, students: new Set<number>() }
      entry.marks += 1
      entry.students.add(row.submissionId)
      categoryMarks.set(category, entry)
      if (!ERROR_CATEGORIES.has(category)) continue
      const line = row.transcription.lines.find((item) => item.number === mark.line)
      const excerpt = normalizeExcerpt(line?.words.slice(mark.wordStart, mark.wordEnd + 1).map((word) => word.t).join(' ') ?? '')
      if (!excerpt) continue
      const key = `${category}|${excerpt}`
      const found = recurring.get(key) ?? { category, excerpt, students: new Set<number>() }
      found.students.add(row.submissionId)
      recurring.set(key, found)
    }
  }

  return {
    totals: { received: rows.length, approved: approved.length, returned: approved.filter((row) => row.gradeReturnedAt).length },
    grade: { average: average(grades), min: grades.length ? Math.min(...grades) : null, max: grades.length ? Math.max(...grades) : null },
    distribution: BANDS.map(([low, high]) => ({ label: `${low} a ${Math.min(10, Math.floor(high))}`, count: grades.filter((grade) => grade >= low && grade < high).length })),
    criteria,
    marksByCategory: [...categoryMarks.entries()]
      .map(([category, entry]) => ({ category, label: MARK_STYLE[category].label, marks: entry.marks, students: entry.students.size }))
      .sort((a, b) => b.students - a.students || b.marks - a.marks),
    // Erro recorrente: o mesmo trecho marcado em pelo menos 2 alunos.
    recurring: [...recurring.values()].filter((item) => item.students.size >= 2).map((item) => ({ category: item.category, excerpt: item.excerpt, students: item.students.size })).sort((a, b) => b.students - a.students).slice(0, 10),
    students: rows.map((row) => ({ submissionId: row.submissionId, studentName: row.studentName, status: row.status, finalGrade: row.finalGrade, returned: Boolean(row.gradeReturnedAt), levels: row.levels })),
  }
}

export async function loadClassPanelRows(promptId: number): Promise<ClassPanelRow[]> {
  const rows = await db.select({
    submissionId: essaySubmissions.id,
    studentName: essaySheets.studentNameSnapshot,
    status: essaySubmissions.status,
    finalGrade: essaySubmissions.finalGrade,
    gradeReturnedAt: essaySubmissions.gradeReturnedAt,
    analysis: essaySubmissions.analysis,
    review: essaySubmissions.teacherReview,
    transcription: essaySubmissions.transcription,
  }).from(essaySubmissions)
    .innerJoin(essaySheets, eq(essaySheets.id, essaySubmissions.essaySheetId))
    .where(eq(essaySubmissions.essayPromptId, promptId))
  return rows
    .map((row) => ({
      ...row,
      analysis: row.analysis as EssayAnalysis | null,
      review: row.review as TeacherReview | null,
      transcription: row.transcription as EssayTranscription | null,
      levels: ((row.review as TeacherReview | null)?.levels ?? {}) as Record<string, number>,
    }))
    .sort((a, b) => a.studentName.localeCompare(b.studentName, 'pt-BR'))
}
