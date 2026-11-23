import { describe, expect, it } from 'vitest'
import { feedbackIsFresh } from './essayFeedbackPrep'

describe('feedbackIsFresh', () => {
  const approvedAt = new Date('2026-11-23T19:00:00Z')
  it('aceita o PDF gerado depois da aprovação', () => {
    expect(feedbackIsFresh({ feedbackDriveFileId: 'f1', feedbackPreparedAt: new Date('2026-11-23T19:01:00Z'), approvedAt })).toBe(true)
  })
  it('refaz o PDF quando a correção foi reaprovada depois', () => {
    expect(feedbackIsFresh({ feedbackDriveFileId: 'f1', feedbackPreparedAt: new Date('2026-11-23T18:59:00Z'), approvedAt })).toBe(false)
  })
  it('refaz quando nunca foi preparado ou não há arquivo', () => {
    expect(feedbackIsFresh({ feedbackDriveFileId: 'f1', feedbackPreparedAt: null, approvedAt })).toBe(false)
    expect(feedbackIsFresh({ feedbackDriveFileId: null, feedbackPreparedAt: new Date(), approvedAt })).toBe(false)
  })
})
