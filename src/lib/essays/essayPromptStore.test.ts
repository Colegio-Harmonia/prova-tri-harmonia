import { describe, expect, it, vi } from 'vitest'

vi.mock('@/db/client', () => ({ db: {} }))

import type { EssayPromptDraft } from './essayPromptDraft'
import { assertSavableReview, draftHash, type StoredReview } from './essayPromptStore'

const draft: EssayPromptDraft = {
  genre: 'Crônica', theme: 'Um dia sem internet', command: 'Escreva uma crônica sobre um dia em que a internet da cidade parou de funcionar.',
  motivatingTexts: [], studentChecklist: [], lines: 20, minimumLines: 7,
}
const review = (patch: Partial<StoredReview> = {}): StoredReview => ({ verdict: 'adequada', summary: 'ok', findings: [], draftHash: draftHash(draft), reviewedAt: '2026-11-23T12:00:00Z', ...patch })

describe('assertSavableReview', () => {
  it('aceita a proposta revisada exatamente como está', () => {
    expect(() => assertSavableReview(draft, review())).not.toThrow()
    expect(() => assertSavableReview(draft, review({ verdict: 'ajustes_recomendados' }))).not.toThrow()
  })

  it('recusa sem revisão, com proposta alterada ou com bloqueio', () => {
    expect(() => assertSavableReview(draft, null)).toThrow('Revise')
    expect(() => assertSavableReview({ ...draft, theme: 'Outro tema qualquer' }, review())).toThrow('mudou')
    expect(() => assertSavableReview(draft, review({ verdict: 'precisa_corrigir' }))).toThrow('corrigir')
  })
})
