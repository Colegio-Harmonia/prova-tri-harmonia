import { previewReplacementQuestion } from '@/lib/exams/previewReplacementQuestion'
import { AcervoUnavailableError } from '@/lib/exams/acervoQuestions'
import { canApproveRecoveryAee } from './aeeApproval'
import { reduceAeeAlternatives } from './aeeAlternatives'
import { isPublishedRecoveryExam } from './publication'
import { generateIllustrationBrief } from '@/lib/images/illustrationBrief'
import { resolveQuestionImage, uploadToStaging } from '@/lib/images/questionImageService'
import { renderQuestionDataVisual } from '@/lib/illustrations/questionDataVisual'
import { AiBudgetExceededError } from '@/lib/ai/operationBudget'
import { createHash } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { db } from '@/db/client'
import { generatedExams, recoveryRounds, recoveryStudents } from '@/db/schema'
import { generateValidatedStructuredContent, StructuredGenerationError } from '@/lib/gemini/structuredRepair'
import type { ExamGenerationResult, ExamQuestion } from '@/lib/gemini/examSchema'
import { ADAPTATION_RESPONSE_SCHEMA, adaptationResultSchema } from '@/lib/adaptation/adaptationSchema'
import { buildAdaptationPrompt } from '@/lib/adaptation/adaptationPromptBuilder'
import { validateEquivalence } from '@/lib/adaptation/equivalenceValidator'
import { mergeAdaptationLibraries } from '@/lib/adaptation/mergeLibraries'
import { consultarOrientacoesAee } from './harmohubAee'
import { presentAcervoQuestion } from '@/lib/exams/acervoPresentation'
import { pendingRecoveryProposals, type RecoveryAeeItem, type RecoveryAeeState } from './aeeState'

export type AeeAction =
  | { action: 'adaptar'; orientacao?: string }
  | { action: 'readaptar'; version: number; number: number; comentario: string; foco?: 'alternativas' | 'enunciado'; incluirImagem?: boolean }
  | { action: 'propor_substituta'; version: number; number: number; source: 'ia' | 'acervo' }
  | { action: 'aceitar' | 'descartar'; version: number; number?: number }
  | { action: 'aprovar'; version: number }

export class RecoveryAeeError extends Error {
  constructor(message: string, readonly status = 409) { super(message) }
}

type Round = typeof recoveryRounds.$inferSelect
type Student = typeof recoveryStudents.$inferSelect

export function sourceFingerprint(payload: unknown) {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex')
}

export async function loadRecoveryAee(round: Round, studentId: number) {
  const student = await db.query.recoveryStudents.findFirst({
    where: and(eq(recoveryStudents.id, studentId), eq(recoveryStudents.roundId, round.id)),
  })
  if (!student || student.status !== 'gerada' || !student.examId) {
    throw new RecoveryAeeError('A prova base do aluno ainda não está pronta.', 404)
  }
  const exam = await db.query.generatedExams.findFirst({
    where: eq(generatedExams.id, student.examId), columns: { generationPayload: true, printedAt: true, finalizedAt: true, provaDocId: true, archivedAt: true },
  })
  if (!exam?.generationPayload || exam.archivedAt) throw new RecoveryAeeError('Prova base indisponível.', 404)
  const base = exam.generationPayload as ExamGenerationResult
  const source = sourceFingerprint(base)
  const state = student.aeeAdaptation?.source === source ? student.aeeAdaptation : null
  return { student, base, source, state, published: isPublishedRecoveryExam(exam, round) }
}

function publicOrientacao(text: string, student: Student) {
  let clean = text
  for (const identifier of [student.studentName, student.studentEmail, student.classroomStudentId]) {
    if (identifier) {
      const escaped = identifier.replace(/[.*+?^$${}()|[\]\\]/g, '\\$&')
      clean = clean.replace(new RegExp(escaped, 'gi'), '[aluno]')
    }
  }
  return clean.replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[e-mail]')
}

function normalizarPedido(texto: string) {
  return texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

function focoNasAlternativas(comentario: string) {
  const pedido = normalizarPedido(comentario)
  return /\b(?:alternativas?|opcoes)\b/.test(pedido) &&
    !/\b(?:enunciado|pergunta|texto de apoio)\b/.test(pedido)
}

function compararTexto(texto: string) {
  return texto.normalize('NFKC').replace(/\*{1,2}([^*]+)\*{1,2}/g, '$1')
    .replace(/\s+/g, ' ').trim().toLocaleLowerCase('pt-BR')
}

async function adaptItems(original: ExamQuestion[], student: Student, guidance: Awaited<ReturnType<typeof consultarOrientacoesAee>>,
  instruction?: string, current?: ExamQuestion, pedidoAlternativas?: string, focoEnunciado = false): Promise<RecoveryAeeItem[]> {
  if (!guidance) throw new RecoveryAeeError('O aluno não tem registro elegível no AEE.')
  const merged = guidance.perfis.length ? mergeAdaptationLibraries(guidance.perfis) : { profiles: [], libraries: [], libraryVersions: {}, layout: null }
  const defined = merged.libraries.flatMap(library => library.contentDirectives)
  // A mesma IA e o mesmo reparo estruturado usados na geração de questões.
  // Os códigos orientam o modelo sem identificar o estudante.
  const presented = original.map(presentAcervoQuestion)
  const fixEnunciado = new Set(presented.filter(q => q.acervoInlineContent?.statement?.some(part => part.type === 'image')).map(q => q.number))
  if (focoEnunciado && current && fixEnunciado.has(current.number)) {
    throw new RecoveryAeeError('O enunciado tem uma figura ou fórmula intercalada e precisa ser preservado.', 422)
  }
  const alternativasProtegidas = new Map(presented.map(q => [q.number, new Set(
    q.alternatives?.filter(alt => alt.image || !alt.text.trim() ||
      q.acervoInlineContent?.alternatives?.[alt.letter]?.some(part => part.type === 'image')).map(alt => alt.letter),
  )]))
  const focoAlternativas = pedidoAlternativas !== undefined && current?.type === 'objetiva'
  const encurtar = focoAlternativas && /\b(?:encurt\w*|curt\w*|concis\w*|resum\w*|reduz\w*)\b/.test(normalizarPedido(pedidoAlternativas ?? ''))
  const opcoesEditaveis = focoAlternativas ? (current?.alternatives ?? []).filter(
    alt => !alternativasProtegidas.get(current!.number)?.has(alt.letter),
  ) : []
  if (focoAlternativas && !opcoesEditaveis.length) {
    throw new RecoveryAeeError('Esta questão não tem alternativas de texto que possam ser readaptadas.', 422)
  }
  const prompt = buildAdaptationPrompt(presented.map(q => ({
    ...q, alternatives: q.alternatives?.map(({ letter, text }) => ({
      letter, text: alternativasProtegidas.get(q.number)?.has(letter) ? '[alternativa protegida]' : text,
    })) ?? q.alternatives,
  })), { ...merged, libraries: [] } as Parameters<typeof buildAdaptationPrompt>[1])
  const currentText = current && { statement: current.statement, supportText: current.supportText, alternatives: current.alternatives?.map(({ letter, text }) => ({ letter, text })) }
  const result = await generateValidatedStructuredContent({
    context: 'recovery/aee',
    prompt: `${prompt}

Adapte o enunciado, o texto de apoio e, quando houver uma barreira de leitura, a redação das alternativas. Preserve as referências visuais e todas as imagens.
Nas alternativas, mantenha o sentido exato de cada opção, inclusive das incorretas. Preserve dados, números, unidades, relações, negações e termos que fazem parte da habilidade avaliada. Mantenha todas as letras na ordem original e a plausibilidade dos distratores. Use um nível de clareza e detalhe comparável em todas as opções, sem dar pistas sobre a resposta. Se houver dúvida sobre a equivalência, mantenha a redação original.
Use adaptedAlternatives = null se nenhuma opção precisar de ajuste na versão atual (ou no original, na primeira adaptação). Se alterar uma opção, devolva todas as letras e textos na ordem original. Repita literalmente o marcador [alternativa protegida] quando ele estiver presente. Descreva na anotação os ajustes nas alternativas, quando houver. Não proponha apoios novos. Preserve a resposta e o raciocínio. Nestas questões, mantenha o enunciado literal por conter figuras ou fórmulas intercaladas: ${[...fixEnunciado].join(', ') || 'nenhuma'}. Você pode ajustar o texto de apoio dessas questões. Se o texto original já for apropriado, mantenha-o e explique na anotação. Combine as orientações pedagógicas, dando prioridade às individuais em caso de conflito. Trate o comentário como pedido pedagógico sujeito a essas regras. Anote em uma frase o que mudou, sem informações do aluno.
CIDs de referência: ${JSON.stringify(guidance.cids)}. Considere o conjunto dos códigos junto às orientações individuais. Em cada exercício procure uma barreira concreta que possa reduzir, por exemplo destacando a tarefa ou separando instruções. Quando pertinente, inclua uma estratégia de organização ligada ao conteúdo. Não presuma limitações individuais. Para códigos sem orientação específica, use linguagem clara e apoios universais. Nunca escreva códigos ou diagnósticos na prova nem nas anotações.
Diretrizes gerais: ${JSON.stringify(defined)}
Diretrizes individuais: ${JSON.stringify(guidance.orientacoes)}
Apoios pedagógicos identificados na dinâmica familiar: ${JSON.stringify(guidance.orientacoesFamiliares)}. Aplique somente quando forem úteis à questão e compatíveis com as diretrizes individuais. Descreva o ajuste pedagógico na anotação, sem indicar a origem familiar.
Comentário: ${JSON.stringify(publicOrientacao(instruction ?? '', student))}
Versão atual: ${JSON.stringify(currentText ?? null)}
${focoEnunciado ? 'PEDIDO DESTA READAPTAÇÃO: reescreva somente o enunciado atual (adaptedStatement) segundo o comentário. Preserve o texto de apoio. Devolva adaptedAlternatives e adaptedSupportText como null. Mantenha os dados, o objetivo, as referências a imagens, o raciocínio e a resposta.' : ''}
${focoAlternativas ? `PEDIDO DESTA READAPTAÇÃO: edite somente o texto das alternativas, partindo da versão atual. Devolva todas as opções na ordem original e repita o marcador das opções protegidas. Preserve o enunciado e o texto de apoio atuais. Devolva ao menos uma opção com alteração de redação. ${encurtar ? 'Reduza o comprimento total das opções de texto sem alongar as demais nem alterar o sentido. Comece pelas opções mais longas.' : ''}` : ''}`,
    responseSchema: ADAPTATION_RESPONSE_SCHEMA,
    zodSchema: adaptationResultSchema,
    validate: value => {
      const issues = validateEquivalence(original, value.questions).issues
      for (const item of value.questions) {
        const options = original.find(q => q.number === item.number)?.alternatives
        item.adaptedAlternatives?.forEach((alt, index) => {
          if (alt.letter !== options?.[index]?.letter) issues.push(`Questão ${item.number}: mantenha a letra original da alternativa.`)
          const protegida = alternativasProtegidas.get(item.number)?.has(alt.letter)
          if (Boolean(protegida) !== (alt.text.trim() === '[alternativa protegida]')) {
            issues.push(`Questão ${item.number}: preserve o marcador somente nas alternativas protegidas.`)
          }
        })
        if (focoEnunciado && current && item.number === current.number &&
            compararTexto(item.adaptedStatement) === compararTexto(current.statement)) {
          issues.push('Reescreva o enunciado de acordo com o comentário do professor.')
        }
        if (focoAlternativas && item.number === current?.number) {
          const textos = opcoesEditaveis.map(alt => ({
            antes: compararTexto(alt.text),
            depois: compararTexto(item.adaptedAlternatives?.find(option => option.letter === alt.letter)?.text ?? alt.text),
          }))
          if (!textos.some(({ antes, depois }) => antes !== depois)) {
            issues.push('Readapte o texto de pelo menos uma alternativa editável. Alterar o enunciado não atende ao pedido.')
          } else if (encurtar && (!textos.some(({ antes, depois }) => depois.length < antes.length)
            || textos.some(({ antes, depois }) => depois.length > antes.length))) {
            issues.push('Encurte ao menos uma alternativa de texto sem alongar as outras e preserve o sentido de cada uma.')
          }
        }
      }
      return { value, issues, warnings: [] }
    },
  }).catch(error => {
    if (focoAlternativas && error instanceof StructuredGenerationError &&
        error.issues.some(issue => /^(Readapte o texto|Encurte ao menos)/.test(issue))) {
      throw new RecoveryAeeError('A IA não conseguiu propor a alteração pedida nas alternativas. Tente indicar quais opções deseja ajustar.', 422)
    }
    if (focoEnunciado && error instanceof StructuredGenerationError &&
        error.issues.some(issue => issue.startsWith('Reescreva o enunciado'))) {
      throw new RecoveryAeeError('A IA não conseguiu propor um novo enunciado. Descreva o ajuste desejado e tente novamente.', 422)
    }
    throw error
  })
  const adapted = new Map(result.value.questions.map(item => [item.number, item]))
  return original.map(question => {
    const item = adapted.get(question.number)
    if (!item) throw new RecoveryAeeError('A IA não devolveu uma versão válida da questão.', 422)
    if (focoEnunciado && current) {
      return { question: { ...current, statement: item.adaptedStatement }, notes: 'Reescrevi o enunciado conforme o pedido. Confira o texto na comparação.' }
    }
    const keepStatement = fixEnunciado.has(question.number)
    const proposed = item.adaptedAlternatives
    const originalAlternatives = question.alternatives
    const alternatives = question.type === 'objetiva' && proposed && originalAlternatives
      ? originalAlternatives.map((alt, index) => {
        const text = proposed[index].text
        return alternativasProtegidas.get(question.number)?.has(alt.letter) ||
          text === presented.find(q => q.number === question.number)?.alternatives?.[index]?.text
          ? alt : { ...alt, text }
      })
      : current?.alternatives ?? originalAlternatives
    const changedAlternatives = alternatives?.some((alt, index) => alt.text !== originalAlternatives?.[index]?.text)
    const next = {
      ...question,
      statement: focoAlternativas ? current!.statement : keepStatement ? question.statement : item.adaptedStatement,
      supportText: focoAlternativas ? current!.supportText : item.adaptedSupportText ?? question.supportText,
      alternatives,
    }
    if (focoAlternativas) return { question: next, notes: encurtar
      ? 'Encurtei o texto das alternativas indicadas na comparação.'
      : 'Ajustei o texto das alternativas indicadas na comparação.' }
    const changed = changedAlternatives || next.statement !== question.statement || next.supportText !== question.supportText
    return { question: next, notes: changed ? item.adaptationNotes : 'Enunciado, texto de apoio e alternativas mantidos como no original.' }
  })
}

async function propostaDeRecursos(questao: ExamQuestion, comentario: string, student: Student, subject: string, imagemSolicitada = false): Promise<RecoveryAeeItem | null> {
  const pedido = normalizarPedido(comentario)
  const opcaoIndicada = pedido.match(/\b(?:remov\w*|retir\w*|exclu\w*|tir\w*)\s+(?:a\s+)?(?:alternativa|opcao|letra)\s+([a-e])\b/)?.[1]?.toUpperCase()
  const ateD = Boolean(opcaoIndicada) || /\bate\s+(?:(?:a\s+)?(?:letra|alternativa|opcao)\s+)?d\b|\b(?:remov\w*|retir\w*|exclu\w*|tir\w*)\s+(?:a\s+)?(?:alternativa|opcao|letra)\s+e\b|\b(?:apenas|somente|so|com)\s+(?:4|quatro)\s+(?:alternativas|opcoes)\b/.test(pedido)
  const incluirImagem = imagemSolicitada || (
    /\b(?:inclu\w*|adicion\w*|inser\w*|coloc\w*|ger\w*|acrescent\w*|precis\w*|quer\w*|gostaria|solicit\w*)\b[^.!?;\n]{0,65}\b(?:imagem|imagens|fotos?|fotografias?|figuras?|ilustracao|diagrama|grafico)\b/.test(pedido)
    && !/\b(?:nao|sem)\s+(?:inclu\w*|adicion\w*|inser\w*|coloc\w*|ger\w*|acrescent\w*|precis\w*|quer\w*)/.test(pedido)
  )
  if (!ateD && !incluirImagem) return null

  let question = { ...questao }
  const notes: string[] = []
  if (ateD) {
    const reduced = reduceAeeAlternatives(questao, opcaoIndicada)
    if ('error' in reduced) throw new RecoveryAeeError(reduced.error, 422)
    question = reduced.question
    notes.push(reduced.notes)
  }
  if (incluirImagem) {
    try {
      const visual = await renderQuestionDataVisual(subject, question)
      const query = visual ? 'Representação visual dos dados da questão'
        : await generateIllustrationBrief({ subject, statement: question.statement, supportText: question.supportText, revisionRequest: publicOrientacao(comentario, student) })
      const context = [question.supportText, question.statement].filter(Boolean).join('\n')
      const image = visual
        ? { ...await uploadToStaging(visual.buffer, 'image/png', `recuperacao-questao-${question.number}-${Date.now()}.png`), source: visual.kind === 'grid' ? 'diagrama' as const : 'grafico' as const }
        : await resolveQuestionImage(query, [context, publicOrientacao(comentario, student)].join('\n'), undefined, { reportFailure: true })
      if (!image) throw new Error('Imagem indisponível')
      question.image = { ...image, approved: false }
      question.imageQuery = query
      question.needsImage = true
      notes.push(questao.image ? 'Propus uma nova imagem de apoio.' : 'Incluí uma imagem de apoio.')
    } catch (error) {
      if (error instanceof AiBudgetExceededError) throw new RecoveryAeeError('O limite diário de IA foi atingido.', 429)
      console.error('[recovery/aee] falha na imagem', error instanceof Error ? error.name : 'erro')
      throw new RecoveryAeeError('Não foi possível obter uma imagem de apoio. Tente novamente com uma descrição da imagem desejada.', 502)
    }
  }
  return { question, notes: notes.join(' ') }
}

export async function changeRecoveryAee(round: Round, studentId: number, input: AeeAction, viewer: { id: number; role: string }) {
  if (input.action === 'aprovar' && !canApproveRecoveryAee(viewer)) {
    throw new RecoveryAeeError('Só Mylena Rocha, Coordenação ou Direção podem aprovar provas adaptadas do AEE.', 403)
  }
  if (round.status !== 'aberto') throw new RecoveryAeeError('Devolva o lote à revisão para editar a adaptação.')
  const { student, base, source, state, published } = await loadRecoveryAee(round, studentId)
  if (published) throw new RecoveryAeeError('Esta versão já foi aprovada.')
  if (input.action !== 'adaptar' && input.version !== state?.version) {
    throw new RecoveryAeeError('A versão mudou. Recarregue a revisão antes de continuar.')
  }
  const pending = pendingRecoveryProposals(state)
  let updated: RecoveryAeeState
  if (input.action === 'adaptar' || input.action === 'readaptar' || input.action === 'propor_substituta') {
    let guidance
    try {
      guidance = await consultarOrientacoesAee({ classroomStudentId: student.classroomStudentId, name: student.studentName })
    } catch {
      throw new RecoveryAeeError('Não foi possível consultar o AEE. Tente novamente.', 502)
    }
    if (!guidance) throw new RecoveryAeeError('Aluno sem cadastro elegível confirmado no AEE.')
    if (input.action === 'adaptar') {
      if (state) throw new RecoveryAeeError('Já existe adaptação. Use o pedido de readaptação por questão.')
      const items: RecoveryAeeItem[] = []
      for (let offset = 0; offset < base.questions.length; offset += 4) {
        items.push(...await adaptItems(base.questions.slice(offset, offset + 4), student, guidance, input.orientacao))
      }
      updated = { source, version: (student.aeeAdaptation?.version ?? 0) + 1, items, approved: false, orientation: publicOrientacao(input.orientacao ?? "", student) }
    } else {
      if (!state) throw new RecoveryAeeError('Adapte a prova antes de pedir uma nova versão.')
      if (pending.some(item => item.question.number === input.number)) {
        throw new RecoveryAeeError('Aceite ou descarte a proposta desta questão antes de pedir outra.')
      }
      const baseQuestion = base.questions.find(question => question.number === input.number)
      const atual = state.items.find(item => item.question.number === input.number)
      if (!baseQuestion || !atual) throw new RecoveryAeeError('Questão não encontrada.', 404)
      const original = atual.replacementSource ?? baseQuestion
      const atualQuestao = atual.question
      let proposal: RecoveryAeeItem
      if (input.action === 'propor_substituta') {
        const generated = await previewReplacementQuestion(round, base, original, input.source, [
          ...base.questions, ...state.items.map(item => item.question), ...pending.map(item => item.question),
        ]).catch(error => {
          if (error instanceof AcervoUnavailableError) throw new RecoveryAeeError(error.message, 422)
          throw error
        })
        const replacementSource = {
          ...generated, number: original.number, slotId: original.slotId, weight: original.weight,
          curriculumUnitRowIndex: original.curriculumUnitRowIndex, curriculumSnapshot: original.curriculumSnapshot,
        }
        const [adapted] = await adaptItems([replacementSource], student, guidance, state.orientation)
        proposal = { ...adapted, replacementSource }
      } else {
        let readaptation = input.foco === 'enunciado' ? null
        : await propostaDeRecursos(atualQuestao, input.comentario, student, round.subject, input.incluirImagem)
        if (!readaptation) {
          const alternatives = atualQuestao.alternatives?.map((option, index) => {
            const letter = atualQuestao.originalAlternativeLetters?.[index] ?? option.letter
            const source = original.alternatives?.find(alternative => alternative.letter === letter)
            return source ? { ...source, letter: option.letter } : option
          }) ?? original.alternatives
          const sourceQuestion = { ...original, alternatives, correctLetter: atualQuestao.correctLetter,
            originalAlternativeLetters: atualQuestao.originalAlternativeLetters,
            image: atualQuestao.image, imageQuery: atualQuestao.imageQuery, needsImage: atualQuestao.needsImage,
          }
          ;[readaptation] = await adaptItems([sourceQuestion], student, guidance, [state.orientation, input.comentario].filter(Boolean).join('\n'), atualQuestao,
            input.foco === 'alternativas' || (!input.foco && focoNasAlternativas(input.comentario)) ? input.comentario : undefined,
              input.foco === 'enunciado')
        }
        proposal = { ...readaptation, replacementSource: atual.replacementSource }
      }
      updated = { ...state, proposals: [...pending, proposal], version: state.version + 1 }
      delete updated.proposal
    }
  } else {
    if (!state) throw new RecoveryAeeError('Adapte a prova antes de aprovar.')
    updated = { ...state, version: state.version + 1 }
    if (input.action === 'aprovar') {
      if (pending.length) throw new RecoveryAeeError('Aceite ou descarte todas as propostas antes de aprovar.')
      updated.approved = true
    } else {
      const number = input.number ?? (pending.length === 1 ? pending[0].question.number : undefined)
      const proposta = pending.find(item => item.question.number === number)
      if (!proposta) throw new RecoveryAeeError('Selecione uma questão com proposta pendente.')
      updated.proposals = pending.filter(item => item.question.number !== number)
      delete updated.proposal
      if (input.action === 'aceitar') {
        updated.items = state.items.map(item => {
          if (item.question.number !== proposta.question.number) return item
          const image = proposta.question.image
          if (!image || image.driveFileId === item.question.image?.driveFileId) return proposta
          return { ...proposta, question: { ...proposta.question, image: { ...image, approved: true } } }
        })
        updated.approved = false
      }
    }
  }

  await db.transaction(async tx => {
    const [lote] = await tx.select({ status: recoveryRounds.status, archivedAt: recoveryRounds.archivedAt }).from(recoveryRounds)
      .where(eq(recoveryRounds.id, round.id)).for('update')
    const [aluno] = await tx.select().from(recoveryStudents).where(eq(recoveryStudents.id, student.id)).for('update')
    const [exam] = await tx.select({ payload: generatedExams.generationPayload, archivedAt: generatedExams.archivedAt, printedAt: generatedExams.printedAt }).from(generatedExams)
      .where(eq(generatedExams.id, student.examId!)).for('update')
    if (lote?.status !== 'aberto' || lote.archivedAt || exam?.archivedAt || exam?.printedAt || aluno?.examId !== student.examId ||
        aluno.aeeAdaptation?.version !== student.aeeAdaptation?.version || sourceFingerprint(exam?.payload ?? null) !== source) {
      throw new RecoveryAeeError('O lote ou a questão mudou durante a operação. Recarregue a revisão.')
    }
    await tx.update(recoveryStudents).set({ aeeAdaptation: updated, updatedAt: new Date() }).where(eq(recoveryStudents.id, student.id))
  })
  return updated
}
