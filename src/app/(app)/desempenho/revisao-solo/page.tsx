import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getCurrentApiUser } from '@/app/api/pedagogical/_helpers/auth'
import { LazyMathText } from '@/components/ui/LazyMathText'
import { isStaffSuperuser } from '@/lib/auth/roles'
import { listSoloReview } from '@/lib/pedagogical/soloReviewService'
import { SOLO_LEVEL_LABELS, soloReviewFilterParams, soloReviewFiltersSchema, type SoloReviewKind } from '@/lib/pedagogical/soloReviewTypes'
import { SoloReviewActions, SoloSuggestionBatchButton } from './SoloReviewActions'

const labelBySegment = {
  'anos-iniciais': 'Anos Iniciais',
  'anos-finais': 'Anos Finais',
  'ensino-medio': 'Ensino Médio',
}
const navClass = 'inline-flex min-h-10 items-center rounded border border-border px-3 py-2 text-sm font-medium text-content-primary hover:bg-surface-subtle'

export default async function SoloReviewPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { user } = await getCurrentApiUser()
  if (!user) redirect('/login')
  if (!isStaffSuperuser(user.role)) redirect('/desempenho')

  const params = await searchParams
  const parsed = soloReviewFiltersSchema.safeParse(params)
  if (!parsed.success) {
    return (
      <div className="space-y-3">
        <h1 className="text-lg font-semibold">Revisão SOLO</h1>
        <p role="alert">Alguns filtros são inválidos. Abra a fila novamente pelo relatório.</p>
        <Link className={navClass} href="/desempenho?visao=bloom#analise-solo">Voltar à análise SOLO</Link>
      </div>
    )
  }
  const filters = parsed.data
  const kind: SoloReviewKind = params.fila === 'discursivas' ? 'discursivas' : 'questoes'
  const requestedPage = typeof params.pagina === 'string' ? Number(params.pagina) : 1
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 && requestedPage <= 100000 ? requestedPage : 1
  const queue = await listSoloReview(filters, kind, page)
  const displayedExamIds = new Set<number>()

  const reportParams = soloReviewFilterParams(filters)
  reportParams.set('visao', 'bloom')
  function queueHref(tab: SoloReviewKind, nextPage = 1) {
    const query = soloReviewFilterParams(filters)
    query.set('fila', tab)
    if (nextPage > 1) query.set('pagina', String(nextPage))
    return `/desempenho/revisao-solo?${query}`
  }
  const scope = [
    filters.segment && labelBySegment[filters.segment],
    filters.subject,
    filters.gradeYear && `${filters.gradeYear}º ano`,
    filters.academicYear,
    filters.bimester && `${filters.bimester}º bimestre`,
    filters.examId && `Prova #${filters.examId}`,
    filters.classroomCourseId && 'Turma selecionada',
    filters.assignedTo && 'Professor selecionado',
    filters.answerType && (filters.answerType === 'objetiva' ? 'Só objetivas' : 'Só discursivas'),
  ].filter(Boolean).join(' · ')

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-content-primary">Revisão SOLO</h1>
          <p className="mt-1 text-sm text-content-secondary">{scope || 'Todas as provas'}</p>
        </div>
        <Link className={navClass} href={`/desempenho?${reportParams}#analise-solo`}>Voltar à análise SOLO</Link>
      </header>

      <nav aria-label="Filas de revisão SOLO" className="flex flex-wrap gap-2 border-b border-border pb-3">
        <Link prefetch={false} aria-current={kind === 'questoes' ? 'page' : undefined} className={`${navClass} aria-[current=page]:bg-surface-subtle aria-[current=page]:border-harmonia-green`} href={queueHref('questoes')}>Questões da prova</Link>
        <Link prefetch={false} aria-current={kind === 'discursivas' ? 'page' : undefined} className={`${navClass} aria-[current=page]:bg-surface-subtle aria-[current=page]:border-harmonia-green`} href={queueHref('discursivas')}>Sugestões nas discursivas</Link>
      </nav>
      <p className="text-sm text-content-secondary">
        O Prova-TRI classifica os itens elegíveis em segundo plano. A revisão nesta página é opcional.
      </p>
      {queue.total > 0 && (
        <p role="status" className="text-sm font-medium text-content-primary">
          {queue.total.toLocaleString('pt-BR')} {queue.total === 1 ? 'item disponível para revisão' : 'itens disponíveis para revisão'}
        </p>
      )}

      {queue.rows.length === 0 && (
        <p className="rounded border border-border bg-surface p-4 text-sm text-content-secondary">
          {kind === 'discursivas' && filters.answerType === 'objetiva'
            ? 'O recorte está filtrado para questões objetivas. Volte ao relatório para incluir discursivas.'
            : page > 1 ? 'Esta página ficou vazia. Volte à página anterior para ver outros itens.'
              : 'Nenhum item disponível para revisão nesta aba.'}
        </p>
      )}

      <ul className="space-y-3">
        {queue.rows.map((item) => {
          const observed = 'studentName' in item ? item : null
          const planned = 'hasMissingSuggestions' in item ? item : null
          const question = item.question
          const itemKey = observed ? `resposta:${observed.classificationId}` : `questao:${item.examId}:${item.questionNumber}`
          const categoryCode = item.category
          const category = categoryCode ? SOLO_LEVEL_LABELS[categoryCode as keyof typeof SOLO_LEVEL_LABELS] ?? categoryCode : null
          const isFirstForExam = Boolean(planned) && !displayedExamIds.has(item.examId)
          displayedExamIds.add(item.examId)
          const suggestionTitle = planned?.classificationSource === 'AI' || observed ? 'Sugestão da IA' : 'Classificação sugerida'
          return (
            <li key={itemKey}>
              {isFirstForExam && planned && (
                <div className="mb-3 flex flex-wrap items-start justify-between gap-3 border-b border-border py-3">
                  <h2 className="text-sm font-semibold">{item.subject} · Prova #{item.examId}</h2>
                  <SoloSuggestionBatchButton examId={item.examId} filters={filters} disabled={!planned.hasMissingSuggestions} />
                </div>
              )}
              <details className="rounded border border-border bg-surface p-4">
                <summary className="cursor-pointer rounded text-content-primary">
                  <span className="font-semibold">{item.subject} · {item.gradeYear}º ano · Prova #{item.examId} · Questão {item.questionNumber}</span>
                  <span className="ml-2 text-sm text-content-secondary">
                    {observed ? `${observed.studentName} · IA sugeriu ${category}` : (
                      <>{question.type === 'objetiva' ? 'Objetiva' : 'Discursiva'} · {category ? `${suggestionTitle}: ${category}` : 'Sem sugestão'}</>
                    )}
                  </span>
                </summary>
                <div className="mt-4 space-y-4">
                  <section aria-label="Questão">
                    <h2 className="text-sm font-semibold">Enunciado</h2>
                    {question.supportText && <p className="mt-1 whitespace-pre-wrap break-words text-sm text-content-secondary"><LazyMathText text={question.supportText} /></p>}
                    <p className="mt-1 whitespace-pre-wrap break-words text-sm"><LazyMathText text={question.statement} /></p>
                    {question.alternatives?.length ? (
                      <ul className="mt-2 space-y-1 text-sm">
                        {question.alternatives.map((alternative) => (
                          <li key={alternative.letter} className="break-words">
                            <span className="font-medium">{alternative.letter}) </span>
                            <LazyMathText text={alternative.text} />
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    <Link href={`/gerar/${item.examId}/revisar`} prefetch={false} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-sm underline">Abrir prova completa (nova aba)</Link>
                  </section>

                  {(question.expectedAnswer || question.correctLetter || question.commentedResolution || question.gradingCriteria) && (
                    <section className="space-y-1 rounded bg-surface-subtle p-3 text-sm">
                      <h2 className="font-semibold">Gabarito e critérios</h2>
                      {question.correctLetter && <p>Alternativa correta {question.correctLetter}</p>}
                      {[question.expectedAnswer, question.commentedResolution, question.gradingCriteria]
                        .filter((value, i, values) => Boolean(value) && values.indexOf(value) === i)
                        .map((value, i) => <p key={i} className="whitespace-pre-wrap break-words"><LazyMathText text={value} /></p>)}
                    </section>
                  )}
                  {observed && (
                    <section className="grid gap-3 md:grid-cols-2">
                      <div className="rounded border border-border p-3 text-sm">
                        <h2 className="font-semibold">Resposta transcrita</h2>
                        <p className="mt-1 whitespace-pre-wrap break-words"><LazyMathText text={observed.studentAnswer || 'Transcrição indisponível.'} /></p>
                      </div>
                      <div className="space-y-2 rounded border border-border p-3 text-sm">
                        <h2 className="font-semibold">Sugestão da IA · {category}</h2>
                        {observed.evidence && <p className="whitespace-pre-wrap break-words"><strong>Evidência </strong><LazyMathText text={observed.evidence} /></p>}
                        {observed.explanation && <p className="whitespace-pre-wrap break-words"><strong>Justificativa </strong><LazyMathText text={observed.explanation} /></p>}
                        {!observed.evidence && !observed.explanation && <p>Sem evidência registrada pela IA.</p>}
                      </div>
                    </section>
                  )}
                  {planned?.classificationId && (
                    <section className="space-y-2 rounded border border-border p-3 text-sm">
                      <h2 className="font-semibold">{suggestionTitle} · {category}</h2>
                      {planned.evidence && <p className="whitespace-pre-wrap break-words"><strong>Evidência </strong><LazyMathText text={planned.evidence} /></p>}
                      {planned.explanation && <p className="whitespace-pre-wrap break-words"><strong>Justificativa </strong><LazyMathText text={planned.explanation} /></p>}
                    </section>
                  )}
                  <SoloReviewActions filters={filters} target={item.classificationId !== null && categoryCode
                    ? { kind, classificationId: item.classificationId, category: categoryCode }
                    : { kind: 'questoes', examId: item.examId, questionNumber: item.questionNumber }} />
                </div>
              </details>
            </li>
          )
        })}
      </ul>
      {(page > 1 || queue.hasNext) && (
        <nav aria-label="Paginação da revisão SOLO" className="flex flex-wrap items-center gap-3">
          {page > 1 && <Link prefetch={false} className={navClass} href={queueHref(kind, page - 1)}>Anterior</Link>}
          <span className="text-sm text-content-secondary">Página {page}</span>
          {queue.hasNext && <Link prefetch={false} className={navClass} href={queueHref(kind, page + 1)}>Próxima</Link>}
        </nav>
      )}
    </div>
  )
}
