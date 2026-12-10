import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { SleepSummary } from '../../lib/api'
import { StageBar } from './StageBar'

const session = { id: 's', night_date: '2026-12-08', duration_minutes: 420, stage_minutes: { DEEP: 60, REM: 90, LIGHT: 240, AWAKE: 30 } } as unknown as SleepSummary

describe('StageBar tooltip', () => {
  it('lists every stage on hover and focus', () => {
    render(<StageBar session={session} />)
    const bar = screen.getByRole('img')
    fireEvent.mouseEnter(bar)
    const tip = screen.getByRole('tooltip')
    expect(tip).toHaveTextContent('Tue, Dec 8')
    for (const t of ['Deep : 1h', 'REM : 1h 30m', 'Light : 4h', 'Awake : 30m']) expect(tip).toHaveTextContent(t)
    fireEvent.mouseLeave(bar)
    fireEvent.focus(bar)
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
  })
})
