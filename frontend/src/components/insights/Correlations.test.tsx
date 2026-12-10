import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { JournalCorrelation } from '../../lib/api'
import { CorrelationsCard } from './Correlations'

const base = { metric: 'heart_rate_variability_ms', source: 'auto' as const, mean_yes: 50, mean_no: 42 }
const ready: JournalCorrelation = { ...base, factor: 'workout_day', r: 0.4, n: 40, sufficient: true, n_yes: 20, n_no: 20, diff: 8 }
const locked: JournalCorrelation = { ...base, factor: 'caffeine', r: null, n: 12, sufficient: false, n_yes: 2, n_no: 10, diff: null }

describe('CorrelationsCard layout', () => {
  it('lets the findings and locked lists fill the card (no max-width caps)', () => {
    render(<CorrelationsCard correlations={[ready, locked]} minEntries={14} />)
    for (const name of ['Findings', 'Locked findings']) {
      expect(screen.getByRole('list', { name }).className).not.toMatch(/max-w-/)
    }
  })
})
