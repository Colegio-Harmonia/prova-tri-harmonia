// Aviso entre componentes da página de Configurações: quando o formulário
// "Ano letivo vigente" salva um ano, o cartão "Encerrar o ano letivo" recarrega
// a prévia (os dois são irmãos num componente de servidor, sem estado comum).
export const ACADEMIC_YEAR_CHANGED_EVENT = 'prova-tri:ano-letivo-alterado'
