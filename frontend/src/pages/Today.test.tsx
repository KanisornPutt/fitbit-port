import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { SummarySleep } from '../lib/api'
import { SleepCard } from './Today'

const night: SummarySleep = {
  id: 's1',
  start_time: '2026-11-27T00:57:00+07:00',
  end_time: '2026-11-27T07:46:00+07:00',
  night_date: '2026-11-27',
  type: 'STAGES',
  duration_minutes: 409,
  stage_minutes: { LIGHT: 200 },
}

describe('SleepCard (backlog C5)', () => {
  it('shows the latest synced night, dated, when last night is not synced yet', () => {
    render(<SleepCard lastNight={null} latest={night} />)

    expect(screen.getByText(/last night isn't synced yet/i)).toBeInTheDocument()
    expect(screen.getByText('6h 49m')).toBeInTheDocument()
    expect(screen.queryByText(/no sleep data synced yet/i)).not.toBeInTheDocument()
  })

  it('shows last night without a caveat when it is synced', () => {
    render(<SleepCard lastNight={night} latest={night} />)

    expect(screen.queryByText(/isn't synced yet/i)).not.toBeInTheDocument()
    expect(screen.getByText('6h 49m')).toBeInTheDocument()
  })

  it('only shows an empty state with no recent session at all', () => {
    render(<SleepCard lastNight={null} latest={null} />)

    expect(screen.getByText(/no sleep recorded in the past 7 days/i)).toBeInTheDocument()
  })
})
