import type { generatedExams } from '@/db/schema'
import type { ExamGenerationResult, ExamQuestion } from '@/lib/gemini/examSchema'
import { getCurriculumForExam } from '@/lib/sheets/curriculumService'
import { planScopeFromExamPayload, planVersionIdFromExamPayload } from '@/lib/curriculum/planCurriculum'
import { AcervoUnavailableError, findAcervoQuestion } from './acervoQuestions'
import { generateQuestionWithUnifiedFlow } from './unifiedQuestionGeneration'

type Exam = Pick<typeof generatedExams.$inferSelect, 'segment' | 'gradeYear' | 'academicYear' | 'subject' | 'bimester'>

export async function previewReplacementQuestion(exam: Exam, payload: ExamGenerationResult, original: ExamQuestion,
  source: 'ia' | 'acervo', excludedQuestions = payload.questions): Promise<ExamQuestion> {
  const codes = original.bnccCodes?.filter(code => code.trim()) ?? []
  if (source === 'acervo') {
    if (!codes.length) throw new AcervoUnavailableError('A busca no banco exige uma habilidade BNCC na questão.')
    const found = await findAcervoQuestion({
      codes, number: original.number, type: original.type, excludedQuestions,
      history: payload.metadata.acervoHistory, visualAid: 'sem_imagem',
    })
    if (!found.question) throw new AcervoUnavailableError(found.reason)
    return found.question
  }

  const curriculum = await getCurriculumForExam({
    segment: exam.segment, gradeYear: exam.gradeYear, academicYear: exam.academicYear, subject: exam.subject,
    bimester: exam.bimester ?? undefined, ...planScopeFromExamPayload(payload), curriculumPlanVersionId: planVersionIdFromExamPayload(payload),
  })
  const { question } = await generateQuestionWithUnifiedFlow({
    curriculum,
    unit: curriculum.units.find(unit => unit.rowIndex === original.curriculumUnitRowIndex)
      ?? curriculum.units.find(unit => unit.habilidades.status === 'mapeado' && unit.habilidades.skills.some(skill => codes.includes(skill.code))),
    sourcePreference: 'ia',
    questionNumber: original.number,
    type: original.type,
    classLabel: payload.metadata.classLabel,
    targetEnemCode: original.plannedEnemSkill?.code ?? undefined,
    targetSkillCodes: codes.length ? codes : undefined,
    excludedQuestions,
    acervoHistory: payload.metadata.acervoHistory,
    forceNoVisual: true,
    instruction: 'Crie uma questão inédita sobre a mesma habilidade ou assunto, sem repetir o enunciado abaixo.',
    statementContext: `Enunciado a substituir: ${original.statement}`,
  })
  return question
}
