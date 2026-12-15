import { NextRequest, NextResponse } from 'next/server'
import { and, count, eq, inArray } from 'drizzle-orm'
import { db } from '@/db/client'
import { generatedExams, examCorrections, examScanUploads, pedagogicalClassifications, pedagogicalTaxonomies, users, importedQuestionClassifications, enemAreas, enemCompetencies, enemSkills, enemCognitiveAxes } from '@/db/schema'
import { auth } from '@/auth/auth'
import { isStaffSuperuser } from '@/lib/auth/roles'
import { answerGradeOnTen, totalGrade } from '@/lib/corrections/totalGrade'
import type { CorrectionAnswer } from '@/types/correction'
import type { ExamGenerationResult } from '@/lib/gemini/examSchema'
import type { Segment } from '@/types/exam'
import { decideResultOrganization, type ResultOrganizationDecisionInput, type ResultOrganizationScope } from '@/lib/ai/resultOrganizationDecision'
import { IMPORTED_SOLO_PLACEHOLDER, SOLO_EXPECTED_LEVELS, SOLO_OBSERVED_LEVELS } from '@/lib/pedagogical/soloReviewTypes'
import { SOLO_AUTOMATIC_PREFIX, soloInputVersion } from '@/lib/pedagogical/soloAutomationPolicy'
import { officialScoreOf, type OfficialScore } from '@/lib/scoring/officialScore'

const BLOOM_LEVELS = ['lembrar', 'compreender', 'aplicar', 'analisar', 'avaliar', 'criar'] as const
const DOK_LEVELS = ['DOK_1', 'DOK_2', 'DOK_3', 'DOK_4'] as const
const INEP_COGNITIVE_AXES = ['DL', 'CF', 'SP', 'CA', 'EP'] as const
const BLOOM_LABELS_FOR_API: Record<string, string> = {
  lembrar: 'Lembrar',
  compreender: 'Compreender',
  aplicar: 'Aplicar',
  analisar: 'Analisar',
  avaliar: 'Avaliar',
  criar: 'Criar',
}
const BNCC_STATUS_ORDER = {
  intervencao: 0,
  desenvolvimento: 1,
  dominio: 2,
  amostra_insuficiente: 3,
} as const

type BnccDevelopmentStatus = keyof typeof BNCC_STATUS_ORDER
type ScoreCount = { scoreSum: number; count: number }
type BloomLevel = (typeof BLOOM_LEVELS)[number]
type DokLevel = (typeof DOK_LEVELS)[number]
type InepAxisCode = (typeof INEP_COGNITIVE_AXES)[number]
type SoloExpectedLevel = (typeof SOLO_EXPECTED_LEVELS)[number]
type SoloObservedLevel = (typeof SOLO_OBSERVED_LEVELS)[number]
type BnccSkillAccumulator = {
  code: string
  summary: string | null
  unitTheme: string | null
  scoreSum: number
  itemCount: number
  subjects: Record<string, number>
  gradeYears: Record<string, number>
  periods: Record<string, ScoreCount>
}

type InepAxisAccumulator = {
  scoreSum: number
  itemCount: number
  subjects: Record<string, number>
  periods: Record<string, ScoreCount>
}

type ProfileBnccAccumulator = ScoreCount & { summary: string | null }
type StudentProfileAccumulator = {
  studentId: string | null
  studentName: string
  grades: number[]
  subjects: Record<string, number>
  periods: Record<string, number>
  itemScoreSum: number
  itemCount: number
  bloom: Record<string, ScoreCount>
  dok: Record<string, ScoreCount>
  bncc: Record<string, ProfileBnccAccumulator>
  inep: Record<string, ScoreCount>
  assessments: Array<{
    examId: number
    subject: string
    period: string
    grade: number
    evaluatedItems: number
    pendingItems: number
    // Nota oficial gravada na pontuação (TRI ou percentual), para o relatório do aluno.
    officialScore: OfficialScore | null
  }>
}

type ManagementGroupAccumulator = {
  key: string
  segment: Segment
  gradeYear: number | null
  subject: string | null
  grades: number[]
  students: Set<string>
  registeredExams: Set<number>
  reviewedExams: Set<number>
  pendingExams: Set<number>
  pendingCorrections: number
  reviewedCorrections: number
  incompleteCorrections: number
}

function avg(nums: number[]): number | null {
  if (nums.length === 0) return null
  return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10
}

function confidenceLevel(sampleSize: number): 'baixa' | 'media' | 'alta' {
  if (sampleSize >= 15) return 'alta'
  if (sampleSize >= 6) return 'media'
  return 'baixa'
}

function periodLabel(row: { academicYear: number; bimester: number | null }) {
  return row.bimester ? `${row.academicYear}.${row.bimester}` : `${row.academicYear}`
}

function gradeYearLabel(segment: Segment, gradeYear: number) {
  const segmentLabel = segment === 'ensino-medio' ? 'Ensino Médio' : segment === 'anos-finais' ? 'Anos Finais' : 'Anos Iniciais'
  return `${segmentLabel} · ${gradeYear}º ano`
}

function studentKey(classroomStudentId: string | null, studentName: string) {
  if (classroomStudentId) return `classroom:${classroomStudentId}`
  return `manual:${studentName.trim().toLocaleLowerCase('pt-BR')}`
}

function managementGroupRow(group: ManagementGroupAccumulator) {
  return {
    key: group.key,
    segment: group.segment,
    gradeYear: group.gradeYear,
    subject: group.subject,
    average: avg(group.grades),
    uniqueStudents: group.students.size,
    uniqueExams: group.reviewedExams.size,
    registeredExams: group.registeredExams.size,
    pendingExams: group.pendingExams.size,
    pendingCorrections: group.pendingCorrections,
    reviewedCorrections: group.reviewedCorrections,
    evaluatedCorrections: group.grades.length,
    incompleteCorrections: group.incompleteCorrections,
  }
}

function percentFromScoreSum(scoreSum: number, itemCount: number) {
  if (itemCount === 0) return null
  return Math.round((scoreSum / (itemCount * 10)) * 100)
}

function bnccDevelopmentStatus(accuracyPercent: number | null, sampleSize: number): BnccDevelopmentStatus {
  if (sampleSize < 3 || accuracyPercent === null) return 'amostra_insuficiente'
  if (accuracyPercent >= 80) return 'dominio'
  if (accuracyPercent >= 60) return 'desenvolvimento'
  return 'intervencao'
}

function categoricalPerformance(accuracyPercent: number | null) {
  if (accuracyPercent === null) return 'sem_evidencia' as const
  if (accuracyPercent < 60) return 'abaixo_referencia' as const
  if (accuracyPercent < 80) return 'em_desenvolvimento' as const
  return 'consolidado' as const
}

function pushScore(record: Record<string, number[]>, key: string, score: number) {
  ;(record[key] ??= []).push(score)
}

function bumpScoreCount(record: Record<string, ScoreCount>, key: string, score: number) {
  const stat = (record[key] ??= { scoreSum: 0, count: 0 })
  stat.scoreSum += score
  stat.count++
}

function bumpCount(record: Record<string, number>, key: string) {
  record[key] = (record[key] ?? 0) + 1
}

function bumpSubjectDistribution(record: Record<string, Record<string, number>>, level: string, subject: string) {
  const bySubject = (record[level] ??= {})
  bySubject[subject] = (bySubject[subject] ?? 0) + 1
}

function sortedCountDistribution(record: Record<string, number>) {
  return Object.entries(record)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, count]) => ({ name, count }))
}

function scoreSummaryEntries(record: Record<string, ScoreCount>) {
  return Object.entries(record)
    .map(([key, stat]) => ({
      key,
      itemCount: stat.count,
      accuracyPercent: percentFromScoreSum(stat.scoreSum, stat.count),
      averageScore: stat.count ? Math.round((stat.scoreSum / stat.count) * 10) / 10 : null,
    }))
    .sort((a, b) => (b.accuracyPercent ?? -1) - (a.accuracyPercent ?? -1) || b.itemCount - a.itemCount || a.key.localeCompare(b.key))
}

function performanceJson(payload: unknown, startedAt: number, init?: ResponseInit) {
  return NextResponse.json(payload, {
    ...init,
    headers: {
      ...init?.headers,
      'Server-Timing': `analytics;dur=${(performance.now() - startedAt).toFixed(1)}`,
    },
  })
}

// Calculado na hora a cada consulta, sem tabela pré-agregada — mesmo
// padrão já usado em /api/stats/dashboard e /api/stats/enem (decisão
// confirmada 17/07/2026: volume de provas da escola é pequeno o
// suficiente pra isso ser instantâneo, e evita todo o problema de
// "quando recalcular" de uma tabela materializada).
export async function GET(req: NextRequest) {
  const startedAt = performance.now()
  const session = await auth()
  if (!session?.user?.email) return performanceJson({ error: 'Não autenticado' }, startedAt, { status: 401 })

  const currentUser = await db.query.users.findFirst({ where: eq(users.email, session.user.email) })
  if (!currentUser) return performanceJson({ error: 'Usuário não encontrado' }, startedAt, { status: 401 })

  const isSuperuser = isStaffSuperuser(currentUser.role)
  const params = req.nextUrl.searchParams
  const requestedSemanticScope = params.get('s')
  const semanticScope: ResultOrganizationScope | null =
    requestedSemanticScope === 'a' ? 'student'
      : requestedSemanticScope === 't' ? 'class'
      : isSuperuser && requestedSemanticScope === 'c' ? 'coordination'
        : isSuperuser && requestedSemanticScope === 'e' ? 'school'
        : null

  // Professor NUNCA vê dado de terceiro, mesmo que force um `assignedTo`
  // diferente na query string — o parâmetro só é aceito de coordenação/
  // direção pra baixo (mesma regra da Subtarefa 6/7, exigida pela
  // Subtarefa 9: "TEACHER só recebe dado das turmas vinculadas a ele").
  // Reforço ENEM é formativo: sua correção pode apoiar o professor, mas não
  // compõe a média institucional de desempenho das provas avaliativas.
  const conditions = [eq(examCorrections.status, 'revisado'), eq(examCorrections.attendanceStatus, 'presente'), eq(generatedExams.examKind, 'prova')]
  const managementExamConditions = [eq(generatedExams.examKind, 'prova')]
  if (!isSuperuser) {
    conditions.push(eq(generatedExams.assignedTo, currentUser.id))
    managementExamConditions.push(eq(generatedExams.assignedTo, currentUser.id))
  }

  // Todo papel pode restringir o próprio recorte; os filtros nunca ampliam o
  // escopo de autorização aplicado acima. Apenas assignedTo é exclusivo da gestão.
  const assignedTo = params.get('assignedTo')
  const subject = params.get('subject')
  const gradeYear = params.get('gradeYear')
  const segment = params.get('segment')
  const classroomCourseId = params.get('classroomCourseId')
  const examIdParam = params.get('examId')
  if (isSuperuser && assignedTo) {
    conditions.push(eq(generatedExams.assignedTo, Number(assignedTo)))
    managementExamConditions.push(eq(generatedExams.assignedTo, Number(assignedTo)))
  }
  if (subject) { conditions.push(eq(generatedExams.subject, subject)); managementExamConditions.push(eq(generatedExams.subject, subject)) }
  if (gradeYear) { conditions.push(eq(generatedExams.gradeYear, Number(gradeYear))); managementExamConditions.push(eq(generatedExams.gradeYear, Number(gradeYear))) }
  if (segment) { conditions.push(eq(generatedExams.segment, segment as Segment)); managementExamConditions.push(eq(generatedExams.segment, segment as Segment)) }
  if (classroomCourseId) { conditions.push(eq(generatedExams.classroomCourseId, classroomCourseId)); managementExamConditions.push(eq(generatedExams.classroomCourseId, classroomCourseId)) }
  if (examIdParam) { conditions.push(eq(generatedExams.id, Number(examIdParam))); managementExamConditions.push(eq(generatedExams.id, Number(examIdParam))) }
  // Tipo de questão: restringe os painéis por questão (Bloom, DOK, BNCC, SOLO,
  // eixos INEP, perfis) a objetivas ou a discursivas. Objetiva vale 0 ou 10 e
  // discursiva tem nota parcial, então misturá-las numa só média esconde a
  // diferença. Notas por prova (geral, disciplina, série, professor, gestão)
  // seguem sendo da prova inteira.
  const answerTypeParam = params.get('answerType')
  if (answerTypeParam && answerTypeParam !== 'objetiva' && answerTypeParam !== 'descritiva') {
    return performanceJson({ error: 'Tipo de questão inválido.' }, startedAt, { status: 400 })
  }
  const answerTypeFilter = answerTypeParam as 'objetiva' | 'descritiva' | null
  const academicYearParam = params.get('academicYear')
  const bimesterParam = params.get('bimester')
  const studentName = params.get('student')?.trim()
  const classroomStudentId = params.get('studentId')?.trim()
  if (academicYearParam) {
    const academicYear = Number(academicYearParam)
    if (!Number.isInteger(academicYear) || academicYear < 2000 || academicYear > 2100) {
      return performanceJson({ error: 'Ano letivo inválido.' }, startedAt, { status: 400 })
    }
    conditions.push(eq(generatedExams.academicYear, academicYear))
    managementExamConditions.push(eq(generatedExams.academicYear, academicYear))
  }
  if (bimesterParam) {
    const bimester = Number(bimesterParam)
    if (!Number.isInteger(bimester) || bimester < 1 || bimester > 4) {
      return performanceJson({ error: 'Bimestre inválido.' }, startedAt, { status: 400 })
    }
    conditions.push(eq(generatedExams.bimester, bimester))
    managementExamConditions.push(eq(generatedExams.bimester, bimester))
  }
  // O aluno não possui conta no sistema. O filtro ainda passa pelo escopo de
  // prova já aplicado acima, portanto não amplia a visão de um professor.
  if (classroomStudentId) conditions.push(eq(examCorrections.classroomStudentId, classroomStudentId))
  else if (studentName) conditions.push(eq(examCorrections.studentName, studentName))

  const rows = await db
    .select({
      examId: generatedExams.id,
      correctionId: examCorrections.id,
      subject: generatedExams.subject,
      gradeYear: generatedExams.gradeYear,
      academicYear: generatedExams.academicYear,
      bimester: generatedExams.bimester,
      segment: generatedExams.segment,
      assignedTo: generatedExams.assignedTo,
      classroomCourseId: generatedExams.classroomCourseId,
      classroomStudentId: examCorrections.classroomStudentId,
      studentName: examCorrections.studentName,
      answers: examCorrections.answers,
      scoreResult: examCorrections.scoreResult,
    })
    .from(examCorrections)
    .innerJoin(generatedExams, eq(examCorrections.examId, generatedExams.id))
    .where(and(...conditions))

  const [managementExamRows, managementCorrectionRows, managementUploadRows] = isSuperuser ? await Promise.all([
    db
      .select({ id: generatedExams.id, segment: generatedExams.segment, gradeYear: generatedExams.gradeYear, subject: generatedExams.subject })
      .from(generatedExams)
      .where(and(...managementExamConditions)),
    db
      .select({ examId: generatedExams.id, segment: generatedExams.segment, gradeYear: generatedExams.gradeYear, subject: generatedExams.subject, status: examCorrections.status })
      .from(examCorrections)
      .innerJoin(generatedExams, eq(examCorrections.examId, generatedExams.id))
      .where(and(...managementExamConditions, eq(examCorrections.attendanceStatus, 'presente'))),
    db.select({ total: count() }).from(examScanUploads)
      .innerJoin(generatedExams, eq(examScanUploads.examId, generatedExams.id))
      .where(and(...managementExamConditions, eq(examScanUploads.status, 'archived'))),
  ]) : [[], [], []]
  const pending = managementCorrectionRows.filter((correction) => correction.status === 'pendente')
  const managementCoverage = {
    registeredExams: managementExamRows.length,
    pendingExams: new Set(pending.map((correction) => correction.examId)).size,
    pendingCorrections: pending.length,
    archivedUploads: managementUploadRows[0]?.total ?? 0,
  }
  const coordinationGroups = new Map<string, ManagementGroupAccumulator>()
  const schoolSegments = new Map<string, ManagementGroupAccumulator>()
  for (const exam of managementExamRows) {
    const groupKey = `${exam.segment}:${exam.gradeYear}:${exam.subject}`
    const coordinationGroup = coordinationGroups.get(groupKey) ?? {
      key: groupKey, segment: exam.segment, gradeYear: exam.gradeYear, subject: exam.subject,
      grades: [], students: new Set<string>(), registeredExams: new Set<number>(), reviewedExams: new Set<number>(), pendingExams: new Set<number>(), pendingCorrections: 0, reviewedCorrections: 0, incompleteCorrections: 0,
    }
    coordinationGroup.registeredExams.add(exam.id)
    coordinationGroups.set(groupKey, coordinationGroup)
    const schoolSegment = schoolSegments.get(exam.segment) ?? {
      key: exam.segment, segment: exam.segment, gradeYear: null, subject: null,
      grades: [], students: new Set<string>(), registeredExams: new Set<number>(), reviewedExams: new Set<number>(), pendingExams: new Set<number>(), pendingCorrections: 0, reviewedCorrections: 0, incompleteCorrections: 0,
    }
    schoolSegment.registeredExams.add(exam.id)
    schoolSegments.set(exam.segment, schoolSegment)
  }
  for (const correction of managementCorrectionRows) {
    const groupKey = `${correction.segment}:${correction.gradeYear}:${correction.subject}`
    const groups = [coordinationGroups.get(groupKey), schoolSegments.get(correction.segment)]
    for (const group of groups) {
      if (!group) continue
      if (correction.status === 'revisado') group.reviewedExams.add(correction.examId)
      if (correction.status === 'pendente') {
        group.pendingExams.add(correction.examId)
        group.pendingCorrections++
      }
    }
  }

  if (rows.length === 0) {
    return performanceJson({
      overall: null,
      bySubject: {},
      byGradeYear: {},
      byBloomLevel: {},
      bloomDashboard: {},
      dokDashboard: {},
      bnccDashboard: {
        summary: { mappedSkillCount: 0, mappedItemLinks: 0, unmappedItemCount: 0 },
        bySubject: [],
        byGradeYear: [],
        skills: [],
      },
      inepAxisDashboard: {
        summary: { classifiedItemCount: 0, unclassifiedEnemItemCount: 0, officialQuestionCount: 0, officialClassifiedQuestionCount: 0, alignedGeneratedQuestionCount: 0, evaluatedAnswerCount: 0 },
        axes: [],
      },
      bloomDokMatrix: {
        summary: { itemCount: 0 },
        rows: [],
      },
      soloDashboard: {
        expected: { summary: { classifiedItemCount: 0, unclassifiedItemCount: 0, classifiedQuestionCount: 0, unclassifiedQuestionCount: 0, pendingReviewQuestionCount: 0, automaticQuestionCount: 0 }, levels: [] },
        observed: { summary: { classifiedAnswerCount: 0, suggestedByAiAnswerCount: 0, approvedAnswerCount: 0, automaticAnswerCount: 0, unclassifiedDiscursiveAnswerCount: 0 }, levels: [] },
      },
      cognitiveProfiles: [],
      management: isSuperuser ? {
        coordinationGroups: [...coordinationGroups.values()].map(managementGroupRow),
        schoolSegments: [...schoolSegments.values()].map(managementGroupRow),
      } : { coordinationGroups: [], schoolSegments: [] },
      coverage: { reviewedCorrections: 0, evaluatedCorrections: 0, incompleteCorrections: 0, uniqueStudents: 0, uniqueExams: 0, ...managementCoverage },
      byProfessor: {},
      topMissedQuestions: [],
      semanticOrganization: null,
    }, startedAt)
  }

  const examIds = [...new Set(rows.map((r) => r.examId))]
  // Não selecione generation_payload junto de cada correção. Uma mesma prova
  // pode ter dezenas de correções e o PostgreSQL repetiria o JSON completo em
  // cada linha. Com milhares de correções isso multiplicava dezenas de MB no
  // driver e podia derrubar o processo por falta de memória. Cada payload é
  // carregado uma única vez e compartilhado por todas as correções da prova.
  const examPayloadRows = await db
    .select({ id: generatedExams.id, generationPayload: generatedExams.generationPayload })
    .from(generatedExams)
    .where(inArray(generatedExams.id, examIds))
  const examPayloadById = new Map(
    examPayloadRows.map((exam) => [exam.id, exam.generationPayload as ExamGenerationResult]),
  )
  const enemBankQuestionIds = [
    ...new Set(
      rows.flatMap((row) => {
        const payload = examPayloadById.get(row.examId)
        if (!payload) return []
        return payload.questions
          .map((question) => question.enemBankRef?.questionId)
          .filter((questionId): questionId is number => questionId != null)
      }),
    ),
  ]
  const [inepAxisRows, taxonomyRows] = await Promise.all([
    enemBankQuestionIds.length
      ? db
          .select({
            questionId: importedQuestionClassifications.questionId,
            code: enemCognitiveAxes.code,
            name: enemCognitiveAxes.name,
            description: enemCognitiveAxes.description,
            source: importedQuestionClassifications.enemClassificationSource,
            areaCode: enemAreas.code,
            areaName: enemAreas.name,
            competencyNumber: enemCompetencies.number,
            competencyDescription: enemCompetencies.description,
            skillCode: enemSkills.code,
            skillDescription: enemSkills.description,
          })
          .from(importedQuestionClassifications)
          .leftJoin(enemAreas, eq(importedQuestionClassifications.enemAreaId, enemAreas.id))
          .leftJoin(enemCompetencies, eq(importedQuestionClassifications.enemCompetencyId, enemCompetencies.id))
          .leftJoin(enemSkills, eq(importedQuestionClassifications.enemSkillId, enemSkills.id))
          .leftJoin(enemCognitiveAxes, eq(importedQuestionClassifications.enemCognitiveAxisId, enemCognitiveAxes.id))
          .where(and(eq(importedQuestionClassifications.source, 'enem'), inArray(importedQuestionClassifications.questionId, enemBankQuestionIds)))
      : Promise.resolve([]),
    db.query.pedagogicalTaxonomies.findMany({
      where: inArray(pedagogicalTaxonomies.code, ['DOK', 'SOLO_EXPECTED', 'SOLO_OBSERVED']),
      columns: { id: true, code: true },
    }),
  ])
  const inepAxisByQuestion = new Map(inepAxisRows.map((row) => [row.questionId, row]))
  const inepAxisInfo = new Map(inepAxisRows.filter((row) => row.code).map((row) => [row.code!, { name: row.name!, description: row.description }]))
  const taxonomyIdByCode = new Map(taxonomyRows.map((taxonomy) => [taxonomy.code, taxonomy.id]))
  const dokTaxonomyId = taxonomyIdByCode.get('DOK')
  const soloExpectedTaxonomyId = taxonomyIdByCode.get('SOLO_EXPECTED')
  const soloObservedTaxonomyId = taxonomyIdByCode.get('SOLO_OBSERVED')

  const correctionIds = [...new Set(rows.map((r) => r.correctionId))]
  const professorIds = [...new Set(rows.map((r) => r.assignedTo).filter((id): id is number => id != null))]
  const [dokClassifications, soloExpectedClassifications, soloObservedClassifications, professors] = await Promise.all([
    dokTaxonomyId
      ? db.query.pedagogicalClassifications.findMany({
        where: and(
          eq(pedagogicalClassifications.classifiableType, 'generated_exam_question'),
          eq(pedagogicalClassifications.taxonomyId, dokTaxonomyId),
          eq(pedagogicalClassifications.isCurrent, true),
          inArray(pedagogicalClassifications.classifiableId, examIds),
        ),
        columns: {
          classifiableId: true,
          classifiableSubId: true,
          classificationCode: true,
        },
      })
      : Promise.resolve([]),
    soloExpectedTaxonomyId
      ? db.query.pedagogicalClassifications.findMany({
        where: and(
          eq(pedagogicalClassifications.classifiableType, 'generated_exam_question'),
          eq(pedagogicalClassifications.taxonomyId, soloExpectedTaxonomyId),
          eq(pedagogicalClassifications.isCurrent, true),
          inArray(pedagogicalClassifications.classifiableId, examIds),
        ),
        columns: {
          classifiableId: true,
          classifiableSubId: true,
          classificationCode: true,
          status: true,
          promptVersion: true,
        },
      })
      : Promise.resolve([]),
    soloObservedTaxonomyId
      ? db.query.pedagogicalClassifications.findMany({
        where: and(
          eq(pedagogicalClassifications.classifiableType, 'exam_correction_answer'),
          eq(pedagogicalClassifications.taxonomyId, soloObservedTaxonomyId),
          eq(pedagogicalClassifications.isCurrent, true),
          inArray(pedagogicalClassifications.classifiableId, correctionIds),
        ),
        columns: {
          classifiableId: true,
          classifiableSubId: true,
          classificationCode: true,
          source: true,
          status: true,
          promptVersion: true,
        },
      })
      : Promise.resolve([]),
    professorIds.length
      ? db.query.users.findMany({ where: inArray(users.id, professorIds), columns: { id: true, name: true } })
      : Promise.resolve([]),
  ])
  const dokByQuestion = new Map(
    dokClassifications
      .filter((c) => c.classifiableSubId != null)
      .map((c) => [`${c.classifiableId}:${c.classifiableSubId}`, c.classificationCode]),
  )
  const soloExpectedByQuestion = new Map(
    soloExpectedClassifications
      .filter((c) => c.classifiableSubId != null)
      .map((c) => [`${c.classifiableId}:${c.classifiableSubId}`, c]),
  )

  const soloObservedByAnswer = new Map(
    soloObservedClassifications
      .filter((c) => c.classifiableSubId != null && c.status !== 'rejeitada')
      .map((c) => [`${c.classifiableId}:${c.classifiableSubId}`, c]),
  )

  const professorNameById = new Map(professors.map((p) => [p.id, p.name]))

  const grades: number[] = []
  const bySubject: Record<string, number[]> = {}
  const byGradeYear: Record<string, number[]> = {}
  const byBloomLevel: Record<string, number[]> = {}
  const bloomScoreSum: Record<string, number> = {}
  const bloomItemCount: Record<string, number> = {}
  const bloomEvolution: Record<string, Record<string, { scoreSum: number; count: number }>> = {}
  const dokScoreSum: Record<string, number> = {}
  const dokItemCount: Record<string, number> = {}
  const dokEvolution: Record<string, Record<string, { scoreSum: number; count: number }>> = {}
  const dokSubjectDistribution: Record<string, Record<string, number>> = {}
  const bloomDokMatrixStats: Record<string, ScoreCount> = {}
  // Mesma matriz separada por tipo de resposta (objetiva 0/10 x discursiva com nota parcial):
  // chaves `bloom:dok:tipo`. Os Sets contam questões distintas (prova:número), não respostas.
  const bloomDokMatrixTypeStats: Record<string, ScoreCount> = {}
  const bloomDokMatrixTypeQuestionKeys: Record<string, Set<string>> = {}
  const soloExpectedStats: Record<string, ScoreCount> = {}
  const soloObservedStats: Record<string, ScoreCount> = {}
  let soloExpectedClassifiedItemCount = 0
  let soloExpectedUnclassifiedItemCount = 0
  // Questões distintas (prova:número) por nível: cada questão conta uma vez,
  // não uma vez por aluno que a respondeu. Os stats acima seguem contando
  // respostas, que é o que sustenta a nota média.
  const soloExpectedQuestionKeysByLevel: Record<string, Set<string>> = {}
  const soloExpectedUnclassifiedQuestionKeys = new Set<string>()
  const soloExpectedPendingReviewQuestionKeys = new Set<string>()
  const soloAutomaticExpectedQuestions = new Set<string>()
  const soloExpectedVersionsByExam = new Map<number, string>()
  const soloObservedVersionsByCorrection = new Map<number, string>()
  let soloObservedClassifiedAnswerCount = 0
  let soloObservedSuggestedByAiAnswerCount = 0
  let soloObservedApprovedAnswerCount = 0
  let soloObservedAutomaticAnswerCount = 0
  let soloObservedUnclassifiedDiscursiveAnswerCount = 0
  const bnccSkills = new Map<string, BnccSkillAccumulator>()
  const bnccBySubject: Record<string, ScoreCount> = {}
  const bnccByGradeYear: Record<string, ScoreCount> = {}
  let bnccMappedItemLinks = 0
  let bnccUnmappedItemCount = 0
  const inepAxisStats: Partial<Record<InepAxisCode, InepAxisAccumulator>> = {}
  let inepClassifiedItemCount = 0
  let inepUnclassifiedEnemItemCount = 0
  const officialEnemQuestionKeys = new Set<string>()
  const alignedGeneratedQuestionKeys = new Set<string>()
  let officialEnemEvaluatedAnswers = 0
  const studentProfiles = new Map<string, StudentProfileAccumulator>()
  const byProfessor: Record<string, number[]> = {}
  // questionKey (examId:questionNumber) -> { subject, wrong, total }
  const questionStats = new Map<string, { subject: string; gradeYear: number; wrong: number; total: number }>()
  let incompleteCorrections = 0
  let evaluatedCorrections = 0

  for (const row of rows) {
    const payload = examPayloadById.get(row.examId)
    if (!payload) continue
    const answers = row.answers as CorrectionAnswer[]
    const questionsByNumber = new Map(payload.questions.map((question) => [question.number, question]))
    for (const question of payload.questions) {
      if (question.source === 'enem_bank') officialEnemQuestionKeys.add(`${row.examId}:${question.number}`)
      else if (question.saeb?.source === 'enem') alignedGeneratedQuestionKeys.add(`${row.examId}:${question.number}`)
    }
    const evaluatedItems = answers.filter((answer) => answerGradeOnTen(answer) !== null).length
    const pendingItems = answers.length - evaluatedItems
    const grade = totalGrade(answers)
    const identity = studentKey(row.classroomStudentId, row.studentName)
    const groupKey = `${row.segment}:${row.gradeYear}:${row.subject}`
    const coordinationGroup = coordinationGroups.get(groupKey) ?? {
      key: groupKey, segment: row.segment, gradeYear: row.gradeYear, subject: row.subject,
      grades: [], students: new Set<string>(), registeredExams: new Set<number>(), reviewedExams: new Set<number>(), pendingExams: new Set<number>(), pendingCorrections: 0, reviewedCorrections: 0, incompleteCorrections: 0,
    }
    const schoolSegment = schoolSegments.get(row.segment) ?? {
      key: row.segment, segment: row.segment, gradeYear: null, subject: null,
      grades: [], students: new Set<string>(), registeredExams: new Set<number>(), reviewedExams: new Set<number>(), pendingExams: new Set<number>(), pendingCorrections: 0, reviewedCorrections: 0, incompleteCorrections: 0,
    }
    for (const group of [coordinationGroup, schoolSegment]) {
      group.reviewedCorrections++
      group.students.add(identity)
      group.reviewedExams.add(row.examId)
      if (grade === null || pendingItems > 0) group.incompleteCorrections++
      if (grade !== null) group.grades.push(grade)
    }
    coordinationGroups.set(groupKey, coordinationGroup)
    schoolSegments.set(row.segment, schoolSegment)
    if (grade === null) {
      incompleteCorrections++
      continue
    }
    evaluatedCorrections++
    if (pendingItems > 0) incompleteCorrections++

    grades.push(grade)
    pushScore(bySubject, row.subject, grade)
    pushScore(byGradeYear, gradeYearLabel(row.segment, row.gradeYear), grade)
    const profileKey = identity
    const studentProfile = studentProfiles.get(profileKey) ?? {
      studentId: row.classroomStudentId,
      studentName: row.studentName,
      grades: [],
      subjects: {},
      periods: {},
      itemScoreSum: 0,
      itemCount: 0,
      bloom: {},
      dok: {},
      bncc: {},
      inep: {},
      assessments: [],
    }
    studentProfile.grades.push(grade)
    bumpCount(studentProfile.subjects, row.subject)
    bumpCount(studentProfile.periods, periodLabel(row))
    studentProfile.assessments.push({
      examId: row.examId,
      subject: row.subject,
      period: periodLabel(row),
      grade,
      evaluatedItems,
      pendingItems,
      officialScore: officialScoreOf(row.scoreResult),
    })
    studentProfiles.set(profileKey, studentProfile)

    if (row.assignedTo) {
      const name = professorNameById.get(row.assignedTo) ?? `#${row.assignedTo}`
      pushScore(byProfessor, name, grade)
    }

    for (const answer of answers) {
      if (answerTypeFilter && answer.type !== answerTypeFilter) continue
      const question = questionsByNumber.get(answer.questionNumber)
      if (!question) continue

      // Nota por nível de Bloom: normaliza ambos os tipos para 0-10,
      // respeitando o peso da questão (inclusive o padrão 1 ponto).
      const questionScore = answerGradeOnTen(answer)
      if (questionScore !== null && questionScore !== undefined) {
        studentProfile.itemScoreSum += questionScore
        studentProfile.itemCount++
        bumpScoreCount(studentProfile.bloom, question.bloomLevel, questionScore)

        pushScore(byBloomLevel, question.bloomLevel, questionScore)
        bloomScoreSum[question.bloomLevel] = (bloomScoreSum[question.bloomLevel] ?? 0) + questionScore
        bloomItemCount[question.bloomLevel] = (bloomItemCount[question.bloomLevel] ?? 0) + 1

        const period = periodLabel(row)
        const byPeriod = (bloomEvolution[question.bloomLevel] ??= {})
        const periodStats = (byPeriod[period] ??= { scoreSum: 0, count: 0 })
        periodStats.scoreSum += questionScore
        periodStats.count++

        const soloExpectedQuestionKey = `${row.examId}:${answer.questionNumber}`
        const storedSoloExpected = soloExpectedByQuestion.get(soloExpectedQuestionKey)
        const embeddedSoloExpected = question.pedagogicalClassification?.soloExpected
        // A importação do acervo preenche um nível provisório com confiança zero.
        const pendingImportedSolo = !storedSoloExpected
          && embeddedSoloExpected?.confidence === 0
          && embeddedSoloExpected.justification === IMPORTED_SOLO_PLACEHOLDER
        const soloExpectedLevel = storedSoloExpected?.classificationCode ?? embeddedSoloExpected?.categoryCode
        const expectedIsAutomatic = storedSoloExpected?.promptVersion?.startsWith(SOLO_AUTOMATIC_PREFIX) ?? false
        let staleAutomaticExpected = false
        if (expectedIsAutomatic) {
          const version = soloExpectedVersionsByExam.get(row.examId) ?? soloInputVersion(payload)
          soloExpectedVersionsByExam.set(row.examId, version)
          staleAutomaticExpected = storedSoloExpected?.promptVersion !== SOLO_AUTOMATIC_PREFIX + version
        }
        if (pendingImportedSolo || staleAutomaticExpected || (storedSoloExpected && storedSoloExpected.status !== 'aprovada')) {
          soloExpectedPendingReviewQuestionKeys.add(soloExpectedQuestionKey)
        } else if (soloExpectedLevel && SOLO_EXPECTED_LEVELS.includes(soloExpectedLevel as SoloExpectedLevel)) {
          bumpScoreCount(soloExpectedStats, soloExpectedLevel, questionScore)
          soloExpectedClassifiedItemCount++
          ;(soloExpectedQuestionKeysByLevel[soloExpectedLevel] ??= new Set()).add(soloExpectedQuestionKey)
          if (expectedIsAutomatic) soloAutomaticExpectedQuestions.add(soloExpectedQuestionKey)
        } else {
          soloExpectedUnclassifiedItemCount++
          soloExpectedUnclassifiedQuestionKeys.add(soloExpectedQuestionKey)
        }

        if (answer.type === 'descritiva') {
          const observed = soloObservedByAnswer.get(`${row.correctionId}:${answer.questionNumber}`)
          const observedIsAutomatic = observed?.promptVersion?.startsWith(SOLO_AUTOMATIC_PREFIX) ?? false
          let staleAutomaticObserved = false
          if (observedIsAutomatic) {
            const version = soloObservedVersionsByCorrection.get(row.correctionId) ?? soloInputVersion(payload, answers)
            soloObservedVersionsByCorrection.set(row.correctionId, version)
            staleAutomaticObserved = observed?.promptVersion !== SOLO_AUTOMATIC_PREFIX + version
          }
          if (!staleAutomaticObserved && observed && SOLO_OBSERVED_LEVELS.includes(observed.classificationCode as SoloObservedLevel)) {
            bumpScoreCount(soloObservedStats, observed.classificationCode, questionScore)
            soloObservedClassifiedAnswerCount++
            if (observedIsAutomatic) soloObservedAutomaticAnswerCount++
            else if (observed.status === 'aprovada') soloObservedApprovedAnswerCount++
            else if (observed.source === 'AI') soloObservedSuggestedByAiAnswerCount++
          } else {
            soloObservedUnclassifiedDiscursiveAnswerCount++
          }
        }

        const dokLevel = dokByQuestion.get(`${row.examId}:${answer.questionNumber}`) ?? question.pedagogicalClassification?.dok.categoryCode
        if (dokLevel && DOK_LEVELS.includes(dokLevel as DokLevel)) {
          bumpScoreCount(studentProfile.dok, dokLevel, questionScore)
          dokScoreSum[dokLevel] = (dokScoreSum[dokLevel] ?? 0) + questionScore
          dokItemCount[dokLevel] = (dokItemCount[dokLevel] ?? 0) + 1
          bumpSubjectDistribution(dokSubjectDistribution, dokLevel, row.subject)
          if (BLOOM_LEVELS.includes(question.bloomLevel as BloomLevel)) {
            bumpScoreCount(bloomDokMatrixStats, `${question.bloomLevel}:${dokLevel}`, questionScore)
            const matrixTypeKey = `${question.bloomLevel}:${dokLevel}:${answer.type}`
            bumpScoreCount(bloomDokMatrixTypeStats, matrixTypeKey, questionScore)
            ;(bloomDokMatrixTypeQuestionKeys[matrixTypeKey] ??= new Set()).add(`${row.examId}:${answer.questionNumber}`)
          }

          const dokByPeriod = (dokEvolution[dokLevel] ??= {})
          const dokPeriodStats = (dokByPeriod[period] ??= { scoreSum: 0, count: 0 })
          dokPeriodStats.scoreSum += questionScore
          dokPeriodStats.count++
        }

        const bnccCodes = Array.isArray(question.bnccCodes) ? question.bnccCodes.filter(Boolean) : []
        if (question.bnccStatus === 'mapeado' && bnccCodes.length > 0) {
          const yearLabel = gradeYearLabel(row.segment, row.gradeYear)
          bumpScoreCount(bnccBySubject, row.subject, questionScore)
          bumpScoreCount(bnccByGradeYear, yearLabel, questionScore)

          for (const code of bnccCodes) {
            const profileBncc = (studentProfile.bncc[code] ??= { scoreSum: 0, count: 0, summary: question.bnccSummary ?? null })
            if (!profileBncc.summary && question.bnccSummary) profileBncc.summary = question.bnccSummary
            profileBncc.scoreSum += questionScore
            profileBncc.count++

            const skill = bnccSkills.get(code) ?? {
              code,
              summary: question.bnccSummary ?? null,
              unitTheme: null,
              scoreSum: 0,
              itemCount: 0,
              subjects: {},
              gradeYears: {},
              periods: {},
            }
            if (!skill.summary && question.bnccSummary) skill.summary = question.bnccSummary
            skill.scoreSum += questionScore
            skill.itemCount++
            bumpCount(skill.subjects, row.subject)
            bumpCount(skill.gradeYears, yearLabel)
            bumpScoreCount(skill.periods, period, questionScore)
            bnccSkills.set(code, skill)
            bnccMappedItemLinks++
          }
        } else {
          bnccUnmappedItemCount++
        }

        const enemQuestionId = question.enemBankRef?.questionId
        if (question.source === 'enem_bank' && enemQuestionId) {
          officialEnemEvaluatedAnswers++
          const axis = inepAxisByQuestion.get(enemQuestionId)
          if (axis?.code && INEP_COGNITIVE_AXES.includes(axis.code as InepAxisCode)) {
            const axisCode = axis.code as InepAxisCode
            bumpScoreCount(studentProfile.inep, axisCode, questionScore)
            const stat = (inepAxisStats[axisCode] ??= {
              scoreSum: 0,
              itemCount: 0,
              subjects: {},
              periods: {},
            })
            stat.scoreSum += questionScore
            stat.itemCount++
            bumpCount(stat.subjects, row.subject)
            bumpScoreCount(stat.periods, period, questionScore)
            inepClassifiedItemCount++
          } else {
            inepUnclassifiedEnemItemCount++
          }
        }
      }

      if (answer.type === 'objetiva' && answer.transcribedAnswer) {
        const key = `${row.examId}:${answer.questionNumber}`
        const stat = questionStats.get(key) ?? { subject: row.subject, gradeYear: row.gradeYear, wrong: 0, total: 0 }
        stat.total++
        if (!answer.isCorrect) stat.wrong++
        questionStats.set(key, stat)
      }
    }
  }

  const topMissedQuestions = [...questionStats.entries()]
    .filter(([, s]) => s.total >= 3) // ignora quem teve poucas respostas — % de erro pouco confiável
    .map(([key, s]) => {
      const [examId, questionNumber] = key.split(':')
      return { examId: Number(examId), questionNumber: Number(questionNumber), subject: s.subject, gradeYear: s.gradeYear, errorRate: Math.round((s.wrong / s.total) * 100) }
    })
    .sort((a, b) => b.errorRate - a.errorRate)
    .slice(0, 10)

  const mapAvg = (record: Record<string, number[]>) => Object.fromEntries(Object.entries(record).map(([k, v]) => [k, { avg: avg(v), count: v.length }]))
  const bloomDashboard = Object.fromEntries(
    BLOOM_LEVELS.map((level) => {
      const count = bloomItemCount[level] ?? 0
      const scoreSum = bloomScoreSum[level] ?? 0
      const evolution = Object.entries(bloomEvolution[level] ?? {})
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([period, stat]) => ({
          period,
          count: stat.count,
          accuracyPercent: percentFromScoreSum(stat.scoreSum, stat.count),
        }))

      return [
        level,
        {
          itemCount: count,
          equivalentCorrect: Math.round((scoreSum / 10) * 10) / 10,
          accuracyPercent: percentFromScoreSum(scoreSum, count),
          averageScore: avg(byBloomLevel[level] ?? []),
          confidence: confidenceLevel(count),
          sampleSize: count,
          insufficientSample: count < 6,
          evolution,
        },
      ]
    }),
  )
  const dokDashboard = Object.fromEntries(
    DOK_LEVELS.map((level) => {
      const count = dokItemCount[level] ?? 0
      const scoreSum = dokScoreSum[level] ?? 0
      const evolution = Object.entries(dokEvolution[level] ?? {})
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([period, stat]) => ({
          period,
          count: stat.count,
          accuracyPercent: percentFromScoreSum(stat.scoreSum, stat.count),
        }))
      const subjectDistribution = Object.entries(dokSubjectDistribution[level] ?? {})
        .sort((a, b) => b[1] - a[1])
        .map(([subject, countBySubject]) => ({ subject, count: countBySubject }))

      return [
        level,
        {
          itemCount: count,
          equivalentCorrect: Math.round((scoreSum / 10) * 10) / 10,
          accuracyPercent: percentFromScoreSum(scoreSum, count),
          confidence: confidenceLevel(count),
          sampleSize: count,
          insufficientSample: count < 6,
          evolution,
          subjectDistribution,
        },
      ]
    }),
  )
  const bnccSkillsList = [...bnccSkills.values()]
    .map((skill) => {
      const accuracyPercent = percentFromScoreSum(skill.scoreSum, skill.itemCount)
      const status = bnccDevelopmentStatus(accuracyPercent, skill.itemCount)
      const evolution = Object.entries(skill.periods)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([period, stat]) => ({
          period,
          count: stat.count,
          accuracyPercent: percentFromScoreSum(stat.scoreSum, stat.count),
        }))

      return {
        code: skill.code,
        summary: skill.summary,
        unitTheme: skill.unitTheme,
        itemCount: skill.itemCount,
        equivalentCorrect: Math.round((skill.scoreSum / 10) * 10) / 10,
        accuracyPercent,
        confidence: confidenceLevel(skill.itemCount),
        sampleSize: skill.itemCount,
        insufficientSample: skill.itemCount < 3,
        status,
        primarySubject: sortedCountDistribution(skill.subjects)[0]?.name ?? '—',
        primaryGradeYear: sortedCountDistribution(skill.gradeYears)[0]?.name ?? '—',
        subjects: sortedCountDistribution(skill.subjects),
        gradeYears: sortedCountDistribution(skill.gradeYears),
        evolution,
      }
    })
    .sort((a, b) => {
      const byStatus = BNCC_STATUS_ORDER[a.status] - BNCC_STATUS_ORDER[b.status]
      if (byStatus !== 0) return byStatus
      return (a.accuracyPercent ?? 101) - (b.accuracyPercent ?? 101) || b.itemCount - a.itemCount || a.code.localeCompare(b.code)
    })

  const mapBnccGroup = (record: Record<string, ScoreCount>) =>
    Object.entries(record)
      .map(([name, stat]) => {
        const accuracyPercent = percentFromScoreSum(stat.scoreSum, stat.count)
        return {
          name,
          itemCount: stat.count,
          accuracyPercent,
          confidence: confidenceLevel(stat.count),
          status: bnccDevelopmentStatus(accuracyPercent, stat.count),
        }
      })
      .sort((a, b) => (a.accuracyPercent ?? 101) - (b.accuracyPercent ?? 101) || b.itemCount - a.itemCount || a.name.localeCompare(b.name))

  const bnccDashboard = {
    summary: {
      mappedSkillCount: bnccSkills.size,
      mappedItemLinks: bnccMappedItemLinks,
      unmappedItemCount: bnccUnmappedItemCount,
    },
    bySubject: mapBnccGroup(bnccBySubject),
    byGradeYear: mapBnccGroup(bnccByGradeYear),
    skills: bnccSkillsList,
  }
  const inepAxisDashboard = {
    summary: {
      classifiedItemCount: inepClassifiedItemCount,
      unclassifiedEnemItemCount: inepUnclassifiedEnemItemCount,
      officialQuestionCount: officialEnemQuestionKeys.size,
      officialClassifiedQuestionCount: inepAxisRows.filter((row) => row.areaCode && row.competencyNumber && row.skillCode && row.code).length,
      alignedGeneratedQuestionCount: alignedGeneratedQuestionKeys.size,
      evaluatedAnswerCount: officialEnemEvaluatedAnswers,
    },
    axes: INEP_COGNITIVE_AXES.map((code) => {
      const stat = inepAxisStats[code] ?? { scoreSum: 0, itemCount: 0, subjects: {}, periods: {} }
      const info = inepAxisInfo.get(code)
      const evolution = Object.entries(stat.periods)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([period, periodStat]) => ({
          period,
          count: periodStat.count,
          accuracyPercent: percentFromScoreSum(periodStat.scoreSum, periodStat.count),
        }))

      return {
        code,
        name: info?.name ?? code,
        description: info?.description ?? null,
        itemCount: stat.itemCount,
        equivalentCorrect: Math.round((stat.scoreSum / 10) * 10) / 10,
        accuracyPercent: percentFromScoreSum(stat.scoreSum, stat.itemCount),
        confidence: confidenceLevel(stat.itemCount),
        sampleSize: stat.itemCount,
        insufficientSample: stat.itemCount < 6,
        subjectDistribution: sortedCountDistribution(stat.subjects).map(({ name, count }) => ({ subject: name, count })),
        evolution,
      }
    }),
  }
  const ANSWER_TYPES = ['objetiva', 'descritiva'] as const
  const matrixTypeCell = (bloomLevel: string, dokLevel: string, type: (typeof ANSWER_TYPES)[number]) => {
    const key = `${bloomLevel}:${dokLevel}:${type}`
    const stat = bloomDokMatrixTypeStats[key] ?? { scoreSum: 0, count: 0 }
    return {
      itemCount: stat.count,
      questionCount: bloomDokMatrixTypeQuestionKeys[key]?.size ?? 0,
      accuracyPercent: percentFromScoreSum(stat.scoreSum, stat.count),
      averageScore: stat.count ? Math.round((stat.scoreSum / stat.count) * 10) / 10 : null,
      confidence: confidenceLevel(stat.count),
      insufficientSample: stat.count < 3,
    }
  }
  const bloomDokMatrixQuestionKeys = new Set(Object.values(bloomDokMatrixTypeQuestionKeys).flatMap((keys) => [...keys]))
  const bloomDokMatrix = {
    summary: {
      itemCount: Object.values(bloomDokMatrixStats).reduce((sum, stat) => sum + stat.count, 0),
      questionCount: bloomDokMatrixQuestionKeys.size,
    },
    rows: BLOOM_LEVELS.map((bloomLevel) => ({
      bloomLevel,
      cells: DOK_LEVELS.map((dokLevel) => {
        const stat = bloomDokMatrixStats[`${bloomLevel}:${dokLevel}`] ?? { scoreSum: 0, count: 0 }
        return {
          bloomLevel,
          dokLevel,
          itemCount: stat.count,
          equivalentCorrect: Math.round((stat.scoreSum / 10) * 10) / 10,
          accuracyPercent: percentFromScoreSum(stat.scoreSum, stat.count),
          sampleSize: stat.count,
          confidence: confidenceLevel(stat.count),
          insufficientSample: stat.count < 3,
          byType: {
            objetiva: matrixTypeCell(bloomLevel, dokLevel, 'objetiva'),
            descritiva: matrixTypeCell(bloomLevel, dokLevel, 'descritiva'),
          },
        }
      }),
    })),
  }
  const mapSoloLevels = (
    levels: readonly string[],
    stats: Record<string, ScoreCount>,
    questionKeysByLevel?: Record<string, Set<string>>,
  ) =>
    levels.map((level) => {
      const stat = stats[level] ?? { scoreSum: 0, count: 0 }
      return {
        level,
        itemCount: stat.count,
        questionCount: questionKeysByLevel ? (questionKeysByLevel[level]?.size ?? 0) : null,
        equivalentCorrect: Math.round((stat.scoreSum / 10) * 10) / 10,
        accuracyPercent: percentFromScoreSum(stat.scoreSum, stat.count),
        averageScore: stat.count ? Math.round((stat.scoreSum / stat.count) * 10) / 10 : null,
        confidence: confidenceLevel(stat.count),
        sampleSize: stat.count,
        insufficientSample: stat.count < 3,
      }
    })

  const soloDashboard = {
    expected: {
      summary: {
        classifiedItemCount: soloExpectedClassifiedItemCount,
        unclassifiedItemCount: soloExpectedUnclassifiedItemCount,
        classifiedQuestionCount: Object.values(soloExpectedQuestionKeysByLevel).reduce((sum, keys) => sum + keys.size, 0),
        unclassifiedQuestionCount: soloExpectedUnclassifiedQuestionKeys.size,
        pendingReviewQuestionCount: soloExpectedPendingReviewQuestionKeys.size,
        automaticQuestionCount: soloAutomaticExpectedQuestions.size,
      },
      levels: mapSoloLevels(SOLO_EXPECTED_LEVELS, soloExpectedStats, soloExpectedQuestionKeysByLevel),
    },
    observed: {
      summary: {
        classifiedAnswerCount: soloObservedClassifiedAnswerCount,
        suggestedByAiAnswerCount: soloObservedSuggestedByAiAnswerCount,
        approvedAnswerCount: soloObservedApprovedAnswerCount,
        automaticAnswerCount: soloObservedAutomaticAnswerCount,
        unclassifiedDiscursiveAnswerCount: soloObservedUnclassifiedDiscursiveAnswerCount,
      },
      levels: mapSoloLevels(SOLO_OBSERVED_LEVELS, soloObservedStats),
    },
  }
  const cognitiveProfiles = [...studentProfiles.values()]
    .map((profile) => {
      const bloomEntries = scoreSummaryEntries(profile.bloom)
      const dokEntries = scoreSummaryEntries(profile.dok)
      const inepEntries = scoreSummaryEntries(profile.inep)
      const bnccEntries = Object.entries(profile.bncc)
        .map(([code, stat]) => ({
          code,
          summary: stat.summary,
          itemCount: stat.count,
          accuracyPercent: percentFromScoreSum(stat.scoreSum, stat.count),
        }))
        .sort((a, b) => (b.accuracyPercent ?? -1) - (a.accuracyPercent ?? -1) || b.itemCount - a.itemCount || a.code.localeCompare(b.code))

      const strengths = [
        ...bloomEntries
          .filter((entry) => entry.itemCount >= 2 && (entry.accuracyPercent ?? 0) >= 75)
          .slice(0, 2)
          .map((entry) => `Bom desempenho em ${BLOOM_LABELS_FOR_API[entry.key] ?? entry.key} (${entry.accuracyPercent}% em ${entry.itemCount} itens).`),
        ...dokEntries
          .filter((entry) => entry.itemCount >= 2 && (entry.accuracyPercent ?? 0) >= 75)
          .slice(0, 1)
          .map((entry) => `Sustenta desempenho em ${entry.key.replace('_', ' ')} (${entry.accuracyPercent}% em ${entry.itemCount} itens).`),
      ].slice(0, 3)

      const development = [
        ...bloomEntries
          .filter((entry) => entry.itemCount >= 2 && (entry.accuracyPercent ?? 100) < 60)
          .slice(-2)
          .map((entry) => `Menor desempenho em ${BLOOM_LABELS_FOR_API[entry.key] ?? entry.key} (${entry.accuracyPercent}% em ${entry.itemCount} itens).`),
        ...dokEntries
          .filter((entry) => entry.itemCount >= 2 && (entry.accuracyPercent ?? 100) < 60)
          .slice(-1)
          .map((entry) => `Queda em ${entry.key.replace('_', ' ')} (${entry.accuracyPercent}% em ${entry.itemCount} itens).`),
      ].slice(0, 3)

      const bnccStrengths = bnccEntries
        .filter((entry) => entry.itemCount >= 3 && (entry.accuracyPercent ?? 0) >= 80)
        .slice(0, 3)
      const bnccInterventions = bnccEntries
        .filter((entry) => entry.itemCount >= 3 && (entry.accuracyPercent ?? 100) < 60)
        .slice(-3)
      const sustainedDok = [...dokEntries]
        .filter((entry) => entry.itemCount >= 2 && (entry.accuracyPercent ?? 0) >= 70)
        .sort((a, b) => DOK_LEVELS.indexOf(b.key as DokLevel) - DOK_LEVELS.indexOf(a.key as DokLevel))[0] ?? null

      const limitations = [
        profile.itemCount < 15 ? `Amostra pequena: ${profile.itemCount} itens corrigidos.` : null,
        Object.keys(profile.subjects).length < 2 ? 'Perfil baseado em apenas uma disciplina.' : null,
        bnccEntries.every((entry) => entry.itemCount < 3) ? 'BNCC sem amostra mínima por habilidade.' : null,
        dokEntries.length === 0 ? 'Sem DOK disponível para esta amostra.' : null,
        inepEntries.length === 0 && profile.assessments.some((assessment) => assessment.subject === 'Química')
          ? 'Há questões oficiais ENEM no recorte, mas sem resposta avaliada para este aluno.'
          : null,
      ].filter((item): item is string => Boolean(item))

      const priorities = bnccInterventions.slice(0, 3).map((entry) => ({
        code: entry.code,
        summary: entry.summary,
        accuracyPercent: entry.accuracyPercent,
        itemCount: entry.itemCount,
        action: `Retomar ${entry.code} e verificar novamente com itens equivalentes.`,
      }))

      return {
        studentId: profile.studentId,
        studentName: profile.studentName,
        overallAverage: avg(profile.grades),
        itemAccuracyPercent: percentFromScoreSum(profile.itemScoreSum, profile.itemCount),
        sampleSize: profile.itemCount,
        confidence: confidenceLevel(profile.itemCount),
        periods: Object.keys(profile.periods).sort(),
        subjects: sortedCountDistribution(profile.subjects),
        strengths,
        development,
        bnccStrengths,
        bnccInterventions,
        sustainedDok: sustainedDok
          ? { level: sustainedDok.key, accuracyPercent: sustainedDok.accuracyPercent, itemCount: sustainedDok.itemCount }
          : null,
        inepHighlights: inepEntries.filter((entry) => entry.itemCount >= 2).slice(0, 2),
        priorities,
        assessments: profile.assessments.sort((a, b) => a.period.localeCompare(b.period) || a.subject.localeCompare(b.subject)),
        evidence: {
          assessmentCount: profile.assessments.length,
          subjectCount: Object.keys(profile.subjects).length,
          periodCount: Object.keys(profile.periods).length,
          evaluatedItemCount: profile.itemCount,
          pendingItemCount: profile.assessments.reduce((sum, assessment) => sum + assessment.pendingItems, 0),
        },
        limitations,
      }
    })
    .sort((a, b) => a.studentName.localeCompare(b.studentName))

  const management = isSuperuser ? {
    coordinationGroups: [...coordinationGroups.values()].map(managementGroupRow).sort((a, b) => a.segment.localeCompare(b.segment) || (a.gradeYear ?? 0) - (b.gradeYear ?? 0) || (a.subject ?? '').localeCompare(b.subject ?? '', 'pt-BR')),
    schoolSegments: [...schoolSegments.values()].map(managementGroupRow).sort((a, b) => a.segment.localeCompare(b.segment)),
  } : { coordinationGroups: [], schoolSegments: [] }

  let semanticOrganization = null
  if (semanticScope) {
    const managementRows = semanticScope === 'school' ? management.schoolSegments : semanticScope === 'coordination' ? management.coordinationGroups : []
    const incompleteShare = incompleteCorrections / Math.max(1, evaluatedCorrections + incompleteCorrections)
    const semanticInput: ResultOrganizationDecisionInput = {
      scope: semanticScope,
      evidence: evaluatedCorrections === 0 ? 'none' : evaluatedCorrections < 3 ? 'limited' : 'sufficient',
      completeness: incompleteCorrections === 0 ? 'complete' : incompleteShare > 0.05 ? 'material_pending' : 'minor_pending',
      skills: bnccDashboard.skills.slice(0, 12).map((skill) => ({
        code: skill.code, description: skill.summary, status: skill.status, confidence: skill.confidence,
      })),
      cognitiveLevels: [
        ...Object.entries(bloomDashboard).map(([level, stat]) => ({ framework: 'bloom' as const, level, performance: categoricalPerformance(stat.accuracyPercent), confidence: stat.confidence })),
        ...Object.entries(dokDashboard).map(([level, stat]) => ({ framework: 'dok' as const, level, performance: categoricalPerformance(stat.accuracyPercent), confidence: stat.confidence })),
      ],
      managementSignals: managementRows.slice(0, 12).map((group) => ({
        segment: group.segment, gradeYear: group.gradeYear, subject: group.subject,
        signal: group.evaluatedCorrections === 0 ? 'sem_evidencia' : group.incompleteCorrections > 0 ? 'incompleto' : (group.average ?? 10) < 6 ? 'abaixo_referencia' : 'adequado',
      })),
    }
    semanticOrganization = await decideResultOrganization(semanticInput)
  }

  const orderedCognitiveProfiles = semanticScope === 'student' && semanticOrganization
    ? cognitiveProfiles.map((profile) => ({
        ...profile,
        priorities: [...profile.priorities].sort((left, right) => {
          const leftIndex = semanticOrganization.prioritizedSkillCodes.indexOf(left.code)
          const rightIndex = semanticOrganization.prioritizedSkillCodes.indexOf(right.code)
          return (leftIndex < 0 ? Number.MAX_SAFE_INTEGER : leftIndex) - (rightIndex < 0 ? Number.MAX_SAFE_INTEGER : rightIndex)
        }),
      }))
    : cognitiveProfiles

  return performanceJson({
    overall: grades.length ? { avg: avg(grades), max: Math.max(...grades), min: Math.min(...grades), count: grades.length } : null,
    coverage: {
      reviewedCorrections: rows.length,
      evaluatedCorrections,
      incompleteCorrections,
      uniqueStudents: new Set(rows.map((row) => studentKey(row.classroomStudentId, row.studentName))).size,
      uniqueExams: examIds.length,
      ...managementCoverage,
    },
    bySubject: mapAvg(bySubject),
    byGradeYear: mapAvg(byGradeYear),
    byBloomLevel: mapAvg(byBloomLevel),
    bloomDashboard,
    dokDashboard,
    bnccDashboard,
    inepAxisDashboard,
    bloomDokMatrix,
    soloDashboard,
    cognitiveProfiles: orderedCognitiveProfiles,
    management,
    byProfessor: isSuperuser ? mapAvg(byProfessor) : {},
    topMissedQuestions,
    semanticOrganization,
  }, startedAt)
}
