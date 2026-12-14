import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { PastWeek } from './goalApi'
import { PastWeeks, metRun } from './PastWeeks'

const week = (start: string, total: number | null, met: boolean | null): PastWeek => ({ start, end: start, daily: [], total, days_with_data: total === null ? 0 : 7, met })
const WEEKS = [
  week('2026-10-19', 90, false),
  week('2026-10-26', null, null),
  week('2026-11-02', 160, true),
  week('2026-11-09', 120, false),
  week('2026-11-16', 151, true),
  week('2026-11-23', 200, true),
  week('2026-11-30', 150, true),
  week('2026-12-07', 170, true),
]

describe('PastWeeks (0.12.2 RPW-02)', () => {
  it('counts the run of met weeks ending with the newest', () => {
    expect(metRun(WEEKS)).toBe(4)
    expect(metRun([...WEEKS, week('2026-12-14', 10, false)])).toBe(0)
  })

  it('says how many weeks met the target, skipping weeks with no data, and labels the target', () => {
    render(<PastWeeks weeks={WEEKS} thisWeek={{ start: '2026-12-14', total: 30 }} target={150} unit="min / week" family="steps" selected={7} onSelect={() => {}} onThisWeek={() => {}} />)
    const fig = screen.getByTestId('past-weeks')
    expect(fig).toHaveTextContent('Met in 5 of the last 7 weeks')
    expect(fig).toHaveTextContent('4-week run')
    expect(fig).toHaveTextContent('target150')
    expect(screen.getByRole('button', { name: /^Week of Dec 7: 170 min, met/ })).toHaveAttribute('aria-pressed', 'true')
    expect(fig).toHaveTextContent('now')
    expect(screen.getByRole('group').getAttribute('aria-label')).toMatch(/week of Dec 7 170, met; this week so far 30\.$/)
  })

  it('says so when none of the 8 weeks has data', () => {
    render(<PastWeeks weeks={WEEKS.map((w) => week(w.start, null, null))} thisWeek={{ start: '2026-12-14', total: null }} target={150} unit="min / week" family="steps" selected={7} onSelect={() => {}} onThisWeek={() => {}} />)
    expect(screen.getByTestId('past-weeks')).toHaveTextContent('No synced weeks yet in the last 8.')
  })
})
