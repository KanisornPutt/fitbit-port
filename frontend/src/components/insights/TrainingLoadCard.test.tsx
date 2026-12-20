import { fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { HeartLoadWeek } from '../../lib/api'
import { renderWithProviders } from '../checkin/testUtils'
import { MONDAYS, belowThree, highWell, makeWeek, spike } from '../heartload/testFixtures'
import { TrainingLoadCard } from './TrainingLoadCard'

function weeks(): HeartLoadWeek[] {
  return MONDAYS.map((m, i) => {
    if (i === 2) return makeWeek(m, { total: 440, target: 400, finding: highWell(110) })
    if (i === 5) return makeWeek(m, { total: 296, target: 400, recovery_avg: 66, recovery_low_days: 4, finding: belowThree() })
    if (i === 7) return makeWeek(m, { total: 672, target: 400, partial: true, recovery_avg: 62, recovery_low_days: 2, recovery_days: 3, finding: spike(168) })
    return makeWeek(m, i < 3 ? { target: null, pct: null } : {})
  })
}

const show = (w = weeks()) =>
  renderWithProviders(<TrainingLoadCard load={{ weeks: w }} normal={70} />)

describe('TrainingLoadCard (Insights weeks chart)', () => {
  it('opens on this week: its %, 8 columns coloured by status, the running one outlined', () => {
    show()
    expect(screen.getByTestId('tl-pct')).toHaveTextContent('168% of your usual week so far')
    const cols = screen.getAllByTestId('tl-week')
    expect(cols).toHaveLength(8)
    expect(cols[7]).toHaveAttribute('aria-pressed', 'true')
    const bars = screen.getAllByTestId('tl-bar')
    expect(bars.map((b) => b.getAttribute('data-status'))).toEqual(['none', 'none', 'building', 'maintaining', 'maintaining', 'under', 'maintaining', 'too_much'])
    expect(bars[7].style.border).toMatch(/dashed/)
    expect(bars[6].style.border).toBe('')
    // The legend names the four statuses.
    const legend = within(screen.getByTestId('tl-legend'))
    for (const s of ['Under your usual', 'Maintaining', 'Building fitness', 'Too much too fast']) expect(legend.getByText(s)).toBeInTheDocument()
  })

  it('recovery circles show the week average, orange when below your normal', () => {
    show()
    const circles = screen.getAllByTestId('hl-rec')
    expect(circles.map((c) => c.textContent)).toEqual(['72', '72', '72', '72', '72', '66', '72', '62'])
    expect(circles[5]).toHaveAttribute('data-low', 'true')
    expect(circles[7]).toHaveAttribute('data-low', 'true')
    expect(circles[0]).not.toHaveAttribute('data-low')
  })

  it('the tooltip tells the recovery average and the low days', () => {
    show()
    fireEvent.mouseEnter(screen.getAllByTestId('tl-week')[5])
    const tip = screen.getByRole('tooltip')
    expect(tip).toHaveTextContent('Week of Dec 7')
    expect(tip).toHaveTextContent('Recovery 66 on average · below your normal (70) on 4 of 7 days')
  })

  it('shows the spike finding for this week, worded as a risk', () => {
    show()
    const f = screen.getByTestId('tl-finding')
    expect(f).toHaveTextContent('Load spike, recovery dropping')
    expect(f).toHaveTextContent('raises the risk of overdoing it')
    expect(f).toHaveTextContent('Recovery, last 3 days: 64, 61, 66 (your normal 70)')
  })

  it('clicking a column selects that week: its %, its finding, and the other findings stay as links', () => {
    show()
    fireEvent.click(screen.getAllByTestId('tl-week')[2]) // high, recovering well
    expect(screen.getAllByTestId('tl-week')[2]).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByTestId('tl-week')[7]).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByTestId('tl-pct')).toHaveTextContent('110% of your usual week · week of Nov 16')
    expect(screen.getByTestId('tl-finding')).toHaveTextContent('Load high, recovering well')
    const past = screen.getAllByTestId('tl-past-btn').map((b) => b.textContent)
    expect(past).toEqual(['Week of Dec 7', 'Week of Dec 21'])
  })

  it('a column with no finding says nothing to report', () => {
    show()
    fireEvent.click(screen.getAllByTestId('tl-week')[4])
    expect(screen.queryByTestId('tl-finding')).toBeNull()
    expect(screen.getByTestId('tl-nothing')).toHaveTextContent('Nothing to report')
  })

  it('past findings are buttons that select their week', () => {
    show()
    const list = within(screen.getByTestId('tl-past'))
    expect(list.getAllByTestId('tl-past-btn').map((b) => b.textContent)).toEqual(['Week of Nov 16', 'Week of Dec 7'])
    expect(list.getByText('Below your usual for 3 weeks')).toBeInTheDocument()
    fireEvent.click(list.getByRole('button', { name: /Week of Dec 7/ }))
    expect(screen.getByTestId('tl-finding')).toHaveTextContent('Below your usual for 3 weeks')
    expect(screen.getByTestId('tl-finding')).toHaveTextContent('(75%, 72%, 70%)')
    expect(screen.getAllByTestId('tl-week')[5]).toHaveAttribute('aria-pressed', 'true')
  })

  it('has an empty state with no weeks', () => {
    show([])
    expect(screen.getByText('Not enough data yet')).toBeInTheDocument()
  })

  it('puts day by day on top, following the selected week', () => {
    show()
    const pair = screen.getByTestId('tl-pair')
    // Day by day comes before the weekly columns.
    expect(pair.compareDocumentPosition(screen.getAllByTestId('tl-week')[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByTestId('tl-pair-h')).toHaveTextContent('last 14 days')
    expect(screen.getByTestId('tl-weeks-h')).toHaveTextContent('Week by week · last 8 weeks')
    // Selecting the week of Dec 7 shows it and the week before.
    fireEvent.click(screen.getAllByTestId('tl-week')[5])
    expect(pair).toHaveAttribute('data-start', '2026-11-30')
    expect(pair).toHaveAttribute('data-end', '2026-12-13')
    expect(screen.getByTestId('tl-pair-h')).toHaveTextContent('weeks of')
  })
})
