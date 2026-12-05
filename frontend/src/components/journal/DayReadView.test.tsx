import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { TEST_OPTIONS, entry } from '../checkin/testUtils'
import { DayReadView } from './DayReadView'

function renderDay(e: ReturnType<typeof entry> | undefined) {
  return render(<DayReadView date="2026-12-04" isToday={false} entry={e} options={TEST_OPTIONS} onOpen={vi.fn()} />)
}

describe('Journal day read view: when it was logged', () => {
  it('shows the day it was logged when that differs from the entry date (backfilled)', () => {
    // 2026-12-05T14:24:06Z is 9:24 PM on Sat, Dec 5 in Asia/Bangkok.
    renderDay(entry({ date: '2026-12-04', logged_at: '2026-12-05T14:24:06Z', updated_at: '2026-12-05T14:24:06Z' }))
    expect(screen.getByText(/Logged Sat, Dec 5 · 9:24 PM/)).toBeInTheDocument()
  })

  it('shows nothing for an entry with no recorded time', () => {
    renderDay(entry({ date: '2026-12-04', logged_at: null, updated_at: null }))
    expect(screen.queryByText(/^Logged/)).not.toBeInTheDocument()
  })

  it('shows nothing for a day with no entry', () => {
    renderDay(undefined)
    expect(screen.queryByText(/^Logged/)).not.toBeInTheDocument()
  })
})
