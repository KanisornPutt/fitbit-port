import { describe, expect, it } from 'vitest'
import { splitReview } from './useWeekly'

describe('splitReview (0.12.2 weekly review)', () => {
  it('splits the recap paragraph from its lines', () => {
    expect(splitReview('A calmer week.\nMore sleep.\n\n- Sleep up\n- Next week: earlier nights')).toEqual({
      recap: 'A calmer week. More sleep.',
      lines: ['Sleep up', 'Next week: earlier nights'],
    })
  })

  it('reads a review with no recap as lines only, not as one raw paragraph', () => {
    expect(splitReview('- Sleep up\n- Next week: earlier nights')).toEqual({ recap: '', lines: ['Sleep up', 'Next week: earlier nights'] })
  })

  it('keeps every line when there are extra blank lines between them', () => {
    expect(splitReview('Recap.\n\n- One\n\n- Two\n\n- Next week: three').lines).toEqual(['One', 'Two', 'Next week: three'])
  })
})
