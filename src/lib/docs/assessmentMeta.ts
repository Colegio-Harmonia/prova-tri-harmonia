import type { Segment } from '@/types/exam'
import { RECOVERY_AEE_TITLE } from '@/lib/recovery/aeeState'
import type { ExamKind } from '@/db/schema'

export type AssessmentMeta = {
  ano: string
  bimestre: string
  disciplina: string
  tituloProva: string
  tituloGabarito: string
  tituloMapa: string
}

export function buildAssessmentMeta(params: {
  segment: Segment
  gradeYear: number
  subject: string
  bimester?: number | null
  // 'reforco_enem' (Módulo 3) troca os títulos dos 3 documentos:
  // Atividade / Gabarito Comentado / Mapa da Atividade.
  examKind?: ExamKind
  enemSkills?: string[]
  periodLabel?: string
  recoveryAee?: boolean
}): AssessmentMeta {
  const ano = `${params.gradeYear}º ano`
  const disciplinaUpper = params.subject.toUpperCase()

  if (params.examKind === 'reforco_enem') {
    const skillsSuffix = params.enemSkills?.length ? ` (${params.enemSkills.join(', ')})` : ''
    return {
      ano,
      bimestre: 'Reforço',
      disciplina: params.subject,
      tituloProva: `ATIVIDADE DE REFORÇO ENEM - ${disciplinaUpper}${skillsSuffix}`,
      tituloGabarito: `GABARITO COMENTADO - ${disciplinaUpper}${skillsSuffix}`,
      tituloMapa: `MAPA DA ATIVIDADE - ${disciplinaUpper}${skillsSuffix}`,
    }
  }

  if (params.examKind === 'atividade') {
    const bimestre = params.bimester ? `${params.bimester}º` : 'Formativa'
    return { ano, bimestre, disciplina: params.subject, tituloProva: `ATIVIDADE - ${disciplinaUpper}`, tituloGabarito: `GABARITO DA ATIVIDADE - ${disciplinaUpper}`, tituloMapa: `MAPA DA ATIVIDADE - ${disciplinaUpper}` }
  }

  if (params.examKind === 'recuperacao') {
    // Prova individual: o nome do aluno nunca vai para o Doc (LGPD); ele é
    // carimbado só no PDF baixado da fila de impressão.
    const bimestre = params.periodLabel ?? (params.bimester ? `${params.bimester}º` : 'Anual')
    return { ano, bimestre, disciplina: params.subject, tituloProva: params.recoveryAee ? RECOVERY_AEE_TITLE : `AVALIAÇÃO DE RECUPERAÇÃO - ${disciplinaUpper}`, tituloGabarito: `GABARITO DA RECUPERAÇÃO - ${disciplinaUpper}`, tituloMapa: `MAPA DA RECUPERAÇÃO - ${disciplinaUpper}` }
  }

  const bimestre = params.bimester ? `${params.bimester}º` : 'Final'
  const tipoAvaliacao = params.bimester ? 'BIMESTRAL' : 'FINAL'

  return {
    ano,
    bimestre,
    disciplina: params.subject,
    tituloProva: `AVALIAÇÃO ${tipoAvaliacao} - ${disciplinaUpper}`,
    tituloGabarito: `GABARITO - ${disciplinaUpper}`,
    tituloMapa: `MAPA DA PROVA - ${disciplinaUpper}`,
  }
}
