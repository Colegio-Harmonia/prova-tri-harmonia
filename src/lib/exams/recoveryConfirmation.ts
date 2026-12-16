// Confirmação digitada para arquivar a recuperação de um ano (sem acesso ao
// banco: o cartão da tela também usa).

/** Texto que a Direção digita para confirmar. */
export function recoveryArchiveConfirmationText(academicYear: number) {
  return `ARQUIVAR RECUPERAÇÃO ${academicYear}`
}

/** Compara a confirmação sem depender de acento, maiúscula ou espaço extra. */
export function sameConfirmation(typed: string, expected: string) {
  const normalize = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().replace(/\s+/g, ' ').toUpperCase()
  return normalize(typed) === normalize(expected)
}
