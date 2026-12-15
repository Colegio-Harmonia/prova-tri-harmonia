// Aviso entre componentes da página de Configurações. O formulário "Ano letivo
// vigente" e o cartão "Encerrar o ano letivo" são irmãos num componente de
// servidor, sem estado comum: quando um deles troca o ano vigente, o outro
// precisa saber (o cartão recarrega a prévia; o formulário mostra o ano novo).
export const ACADEMIC_YEAR_CHANGED_EVENT = 'prova-tri:ano-letivo-alterado'

export type AcademicYearChange = { year: number; source: 'formulario' | 'encerramento' }

export function announceAcademicYearChange(change: AcademicYearChange) {
  window.dispatchEvent(new CustomEvent<AcademicYearChange>(ACADEMIC_YEAR_CHANGED_EVENT, { detail: change }))
}

/** Escuta trocas do ano vigente; devolve a função que para de escutar. */
export function onAcademicYearChange(handler: (change: AcademicYearChange) => void) {
  const listener = (event: Event) => {
    const change = (event as CustomEvent<AcademicYearChange>).detail
    if (change && Number.isInteger(change.year)) handler(change)
  }
  window.addEventListener(ACADEMIC_YEAR_CHANGED_EVENT, listener)
  return () => window.removeEventListener(ACADEMIC_YEAR_CHANGED_EVENT, listener)
}
