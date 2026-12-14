type ActivityWorkflowExam = {
  examKind: string
  status: string
  createdBy: number
}

// Toda atividade pertence ao professor que a criou. Ela não entra na fila de
// distribuição e aprovação das provas formais: o próprio criador revisa o
// conteúdo, gera os documentos e registra a aplicação.
export function isSelfManagedActivity(exam: Pick<ActivityWorkflowExam, 'examKind'>) {
  return exam.examKind === 'reforco_enem' || exam.examKind === 'atividade'
}

export function canManageOwnActivity(
  exam: ActivityWorkflowExam,
  currentUserId: number | null,
  isStaff: boolean,
) {
  return isSelfManagedActivity(exam) && (isStaff || (currentUserId !== null && exam.createdBy === currentUserId))
}

export function canFinalizeOwnActivity(
  exam: ActivityWorkflowExam,
  currentUserId: number | null,
  isStaff: boolean,
) {
  return exam.status === 'rascunho' && canManageOwnActivity(exam, currentUserId, isStaff)
}

// Atividade FI/FII (14/12/2026) segue o caminho da prova: impressa com o
// cartão-resposta, escaneada e corrigida aqui, para o aluno treinar no
// formato da prova. As publicadas antes no Google Forms do Classroom
// (`usesClassroomForm`) e o Reforço ENEM continuam com o fluxo antigo:
// finalizada → aplicada, com a correção fora do sistema.
export function usesPrintedAnswerSheets(exam: Pick<ActivityWorkflowExam, 'examKind'>, usesClassroomForm = false) {
  return exam.examKind === 'prova' || (exam.examKind === 'atividade' && !usesClassroomForm)
}

export function canMarkOwnActivityPrinted(
  exam: ActivityWorkflowExam,
  currentUserId: number | null,
  isStaff: boolean,
  usesClassroomForm = false,
) {
  return exam.examKind === 'atividade' && usesPrintedAnswerSheets(exam, usesClassroomForm) &&
    exam.status === 'aprovado' && canManageOwnActivity(exam, currentUserId, isStaff)
}

/** Atividade impressa só é aplicada depois de impressa; as demais, direto após finalizar. */
export function canMarkOwnActivityApplied(
  exam: ActivityWorkflowExam,
  currentUserId: number | null,
  isStaff: boolean,
  usesClassroomForm = false,
) {
  const readyStatus = exam.examKind === 'atividade' && usesPrintedAnswerSheets(exam, usesClassroomForm) ? 'impresso' : 'aprovado'
  return exam.status === readyStatus && canManageOwnActivity(exam, currentUserId, isStaff)
}
