import { describe, expect, it } from 'vitest'
import { buildGerarProvaJobPayloads, BatchValidationError } from './enqueue'
import { gerarAtividadeJobPayloadSchema, gerarProvaJobPayloadSchema, nextStatusAfterFailure, transcreverScanJobPayloadSchema } from './types'

const baseInput = {
  segment: 'anos-finais' as const,
  gradeYear: 8,
  academicYear: 2026,
  classLabel: '8º Ano B',
  subjects: ['História', 'Geografia', 'Português'],
  config: { bimester: 2, questionCount: 14, curriculumPlanIds: { História: 11, Geografia: 12, Português: 13 } },
}

describe('buildGerarProvaJobPayloads', () => {
  it.each(['acervo', 'ia'] as const)('preserva a origem %s escolhida pelo professor em todas as disciplinas', (questionSource) => {
    const payloads = buildGerarProvaJobPayloads({ ...baseInput, config: { ...baseInput.config, questionSource } })
    expect(payloads.every((payload) => payload.questionSource === questionSource)).toBe(true)
  })

  it('expande N disciplinas em N payloads com a mesma config', () => {
    const payloads = buildGerarProvaJobPayloads(baseInput)
    expect(payloads).toHaveLength(3)
    expect(payloads.map((p) => p.subject)).toEqual(['História', 'Geografia', 'Português'])
    for (const p of payloads) {
      expect(p.segment).toBe('anos-finais')
      expect(p.gradeYear).toBe(8)
      expect(p.bimester).toBe(2)
      expect(p.questionCount).toBe(14)
      expect(p.classLabel).toBe('8º Ano B')
    }
    expect(payloads.map((p) => p.curriculumPlanId)).toEqual([11, 12, 13])
  })

  it('deduplica e ignora disciplinas vazias/espaço', () => {
    const payloads = buildGerarProvaJobPayloads({
      ...baseInput,
      subjects: [' História ', 'História', '', '  ', 'Geografia'],
    })
    expect(payloads.map((p) => p.subject)).toEqual(['História', 'Geografia'])
  })

  it('rejeita batch sem nenhuma disciplina válida', () => {
    expect(() => buildGerarProvaJobPayloads({ ...baseInput, subjects: ['', '  '] })).toThrow(BatchValidationError)
  })

  it('rejeita geração sem planejamento aprovado por disciplina', () => {
    expect(() => buildGerarProvaJobPayloads({ ...baseInput, config: { bimester: 2, questionCount: 14 } })).toThrow(/planejamento aprovado/i)
  })

  it('rejeita questões do banco ENEM com mais de uma disciplina', () => {
    expect(() =>
      buildGerarProvaJobPayloads({
        ...baseInput,
        subjects: ['Matemática', 'Física'],
        config: { questionCount: 10, enemBankQuestionIds: [1, 2, 3], curriculumPlanIds: { Matemática: 11, Física: 12 } },
      }),
    ).toThrow(BatchValidationError)
  })

  it('aceita banco ENEM com disciplina única e valida o total 10-30', () => {
    const payloads = buildGerarProvaJobPayloads({
      ...baseInput,
      subjects: ['Matemática'],
      config: { questionCount: 10, enemBankQuestionIds: [1, 2, 3], curriculumPlanIds: { Matemática: 11 } },
    })
    expect(payloads).toHaveLength(1)
    expect(payloads[0].enemBankQuestionIds).toEqual([1, 2, 3])
  })

  it('rejeita total de questões fora de 10-30', () => {
    expect(() =>
      buildGerarProvaJobPayloads({ ...baseInput, config: { questionCount: 5 } }),
    ).toThrow(BatchValidationError)
    expect(() =>
      buildGerarProvaJobPayloads({
        ...baseInput,
        subjects: ['Matemática'],
        config: { questionCount: 30, enemBankQuestionIds: [1], curriculumPlanIds: { Matemática: 11 } },
      }),
    ).toThrow(BatchValidationError)
  })
})

describe('gerarProvaJobPayloadSchema', () => {
  it('aceita prova só de banco ENEM (questionCount 0 + 12 do banco)', () => {
    const parsed = gerarProvaJobPayloadSchema.safeParse({
      segment: 'ensino-medio',
      gradeYear: 3,
      subject: 'Matemática',
      questionCount: 0,
      enemBankQuestionIds: Array.from({ length: 12 }, (_, i) => i + 1),
    })
    expect(parsed.success).toBe(true)
    if (parsed.success) expect(parsed.data.objectivePercentage).toBe(70)
  })

  it('preserva a proporção escolhida entre alternativas e dissertativas', () => {
    const parsed = gerarProvaJobPayloadSchema.safeParse({
      segment: 'anos-finais', gradeYear: 8, subject: 'Ciências', questionCount: 20, objectivePercentage: 35,
    })
    expect(parsed.success).toBe(true)
    if (parsed.success) expect(parsed.data.objectivePercentage).toBe(35)
  })

  it('rejeita payload sem shape de job (JSONB não confiável)', () => {
    expect(gerarProvaJobPayloadSchema.safeParse({ foo: 'bar' }).success).toBe(false)
    expect(gerarProvaJobPayloadSchema.safeParse(null).success).toBe(false)
  })
})

describe('gerarAtividadeJobPayloadSchema', () => {
  const baseActivity = {
    academicYear: 2026,
    subject: 'Língua Portuguesa',
    questionCount: 12,
    bnccCodes: ['EM13LP01'],
  }

  it('aceita atividades do 1º ao 3º ano do Ensino Médio', () => {
    expect(gerarAtividadeJobPayloadSchema.safeParse({ ...baseActivity, segment: 'ensino-medio', gradeYear: 1 }).success).toBe(true)
    expect(gerarAtividadeJobPayloadSchema.safeParse({ ...baseActivity, segment: 'ensino-medio', gradeYear: 3 }).success).toBe(true)
  })

  it('rejeita séries incompatíveis com o segmento', () => {
    expect(gerarAtividadeJobPayloadSchema.safeParse({ ...baseActivity, segment: 'ensino-medio', gradeYear: 4 }).success).toBe(false)
    expect(gerarAtividadeJobPayloadSchema.safeParse({ ...baseActivity, segment: 'anos-iniciais', gradeYear: 1 }).success).toBe(false)
  })

  it('preserva a intenção de recuperação e mantém formativa como padrão legado', () => {
    const recovery = gerarAtividadeJobPayloadSchema.parse({ ...baseActivity, segment: 'anos-finais', gradeYear: 6, pedagogicalIntent: 'recuperacao' })
    const legacy = gerarAtividadeJobPayloadSchema.parse({ ...baseActivity, segment: 'anos-finais', gradeYear: 6 })
    expect(recovery.pedagogicalIntent).toBe('recuperacao')
    expect(legacy.pedagogicalIntent).toBe('formativa')
  })

  // A atividade é impressa com o cartão-resposta (até 15 objetivas) e sai com
  // 70% de objetivas: 22 questões dão 15 objetivas, 23 dariam 16.
  it('limita a quantidade de questões ao que cabe no cartão-resposta', () => {
    const activity = { ...baseActivity, segment: 'anos-finais' as const, gradeYear: 6 }
    expect(gerarAtividadeJobPayloadSchema.safeParse({ ...activity, questionCount: 22 }).success).toBe(true)
    const tooMany = gerarAtividadeJobPayloadSchema.safeParse({ ...activity, questionCount: 23 })
    expect(tooMany.success).toBe(false)
    expect(tooMany.error?.issues[0]).toMatchObject({ path: ['questionCount'], message: expect.stringContaining('15 objetivas') })
  })

  it('lote antigo de recuperação mantém o próprio limite', () => {
    const recovery = { ...baseActivity, segment: 'anos-finais' as const, gradeYear: 6, questionCount: 30, recoveryStudentId: 7 }
    expect(gerarAtividadeJobPayloadSchema.safeParse(recovery).success).toBe(true)
  })

  it('aceita mais de 10 habilidades BNCC (sem teto artificial)', () => {
    const codes = ['EF08LP04', 'EF08LP11', 'EF09LP01', 'EF09LP04', 'EF09LP05', 'EF09LP07', 'EF09LP08', 'EF09LP10', 'EF09LP12', 'EF15LP08', 'EF67LP05', 'EF67LP31']
    expect(codes).toHaveLength(12)
    expect(gerarAtividadeJobPayloadSchema.safeParse({ ...baseActivity, segment: 'anos-finais', gradeYear: 6, bnccCodes: codes }).success).toBe(true)
  })

  it('continua exigindo pelo menos uma habilidade BNCC', () => {
    expect(gerarAtividadeJobPayloadSchema.safeParse({ ...baseActivity, segment: 'anos-finais', gradeYear: 6, bnccCodes: [] }).success).toBe(false)
  })
})

describe('nextStatusAfterFailure', () => {
  it('não repete uma prova inteira após recusa permanente de pagamento/configuração', () => {
    expect(nextStatusAfterFailure(1, 2, false)).toBe('erro')
  })
  it('volta pra pendente enquanto há tentativas sobrando', () => {
    expect(nextStatusAfterFailure(1, 2)).toBe('pendente')
  })

  it('vira erro definitivo na última tentativa (ou além)', () => {
    expect(nextStatusAfterFailure(2, 2)).toBe('erro')
    expect(nextStatusAfterFailure(3, 2)).toBe('erro')
  })
})

describe('transcreverScanJobPayloadSchema', () => {
  it('aceita somente referências opacas da página e da questão', () => {
    const parsed = transcreverScanJobPayloadSchema.safeParse({ examId: 30, pageId: 402, questionNumber: 11 })
    expect(parsed.success).toBe(true)
  })

  it('rejeita conteúdo do aluno no payload persistido', () => {
    expect(transcreverScanJobPayloadSchema.safeParse({ examId: 30, pageId: 402, questionNumber: 11, transcription: 'resposta manuscrita' }).success).toBe(false)
  })
})
