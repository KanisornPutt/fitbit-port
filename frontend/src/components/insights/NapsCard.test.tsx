import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { JournalCorrelation, NapPatterns } from '../../lib/api'
import { NapsCard, napFindings } from './NapsCard'

const row = (metric: string, over: Partial<JournalCorrelation> = {}): JournalCorrelation => ({
  factor: 'nap', metric, r: -0.4, n: 59, sufficient: true, source: 'auto', n_yes: 9, n_no: 50,
  mean_yes: 400, mean_no: 437, diff: -37, clear: true, ...over,
})

describe('NapsCard (RN-04)', () => {
  it('states clear findings only, in plain words', () => {
    const naps: NapPatterns = { nap_days: 9, days: 59, rows: [row('asleep_minutes'), row('sleep_score', { diff: -7 }), row('recovery', { clear: false })] }
    expect(napFindings(naps)).toEqual([
      'On nap days, time asleep the night before tends to be 37m shorter (9 nap days vs 50 without).',
      'On nap days, sleep score the night before tends to be 7 points lower (9 nap days vs 50 without).',
    ])
    render(<NapsCard naps={naps} />)
    expect(screen.getByTestId('naps-card')).toHaveTextContent('9 days with a nap out of 59')
    expect(screen.getByText(/not proof of cause/)).toBeInTheDocument()
  })

  it('says when there are too few naps, or no clear link', () => {
    const few: NapPatterns = { nap_days: 2, days: 40, rows: [row('asleep_minutes', { sufficient: false, clear: false })] }
    const { rerender } = render(<NapsCard naps={few} />)
    expect(screen.getByText(/Not enough nap days yet/)).toBeInTheDocument()
    rerender(<NapsCard naps={{ ...few, nap_days: 8, rows: [row('asleep_minutes', { clear: false })] }} />)
    expect(screen.getByText(/No clear link yet/)).toBeInTheDocument()
  })

  it('renders nothing for an older API', () => {
    render(<NapsCard naps={undefined} />)
    expect(screen.queryByTestId('naps-card')).toBeNull()
  })
})
