// Atividade FI/FII é impressa com o mesmo cartão-resposta da prova (14/12/2026):
// o aluno treina no formato em que faz a prova. O cartão lê até 15 objetivas,
// e a atividade sai com 70% de objetivas (padrão da geração), então a
// quantidade de questões fica limitada a que mantém as objetivas no cartão.

/** Objetivas que cabem no cartão-resposta (ver `planSheetPages`). */
export const ANSWER_CARD_MAX_OBJECTIVES = 15

/** Proporção de objetivas usada na geração de atividades (generateExamCore). */
export const ACTIVITY_OBJECTIVE_PERCENTAGE = 70

export function activityObjectiveCount(questionCount: number) {
  return Math.round(questionCount * ACTIVITY_OBJECTIVE_PERCENTAGE / 100)
}

/** Maior quantidade de questões cujas objetivas ainda cabem no cartão. */
export const ACTIVITY_MAX_QUESTIONS = (() => {
  let count = 1
  while (activityObjectiveCount(count + 1) <= ANSWER_CARD_MAX_OBJECTIVES) count += 1
  return count
})()

export const ACTIVITY_QUESTION_LIMIT_MESSAGE = `A atividade é impressa com o cartão-resposta, que aceita até ${ANSWER_CARD_MAX_OBJECTIVES} objetivas: escolha até ${ACTIVITY_MAX_QUESTIONS} questões.`
