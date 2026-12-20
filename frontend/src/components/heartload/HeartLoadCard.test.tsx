import { fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderWithProviders } from '../checkin/testUtils'
import { HeartLoadCard } from './HeartLoadCard'
import { MONDAYS, makeWeek } from './testFixtures'
import { ringLaps } from './HeartRing'

function show(weeks = [makeWeek(MONDAYS[6]), makeWeek(MONDAYS[7], { total: 280, target: 400, partial: true, to_go: 120, days_left: 3 })], today = '2026-12-22') {
  return renderWithProviders(<HeartLoadCard weeks={weeks} todayKey={today} />)
}

/** The bar is as wide as the test says (jsdom has no layout). */
function widthOf(px: number) {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(px)
}

afterEach(() => vi.restoreAllMocks())

describe('HeartLoadCard (Activity)', () => {
  it('headline: total, "of N · %", the heading-for chip and what is left', () => {
    show()
    expect(screen.getByRole('heading', { name: 'Heart load' })).toBeInTheDocument()
    expect(screen.getByTestId('hl-of')).toHaveTextContent('of 400 · 70%')
    expect(screen.getByTestId('hl-chip')).toHaveTextContent('Heading for: Under your usual')
    expect(screen.getByText('120 to go to your usual week · 3 days left')).toBeInTheDocument()
  })

  it('a finished week has the plain status and "Week done"', () => {
    show([makeWeek(MONDAYS[6], { total: 424, target: 400 })])
    expect(screen.getByTestId('hl-chip')).toHaveTextContent(/^Maintaining$/)
    expect(screen.getByText('Week done')).toBeInTheDocument()
  })

  it('the marker sits at the week % of the 0–200% bar, and the fill ends there', () => {
    show([makeWeek(MONDAYS[6], { total: 500, target: 400 })]) // 125%
    expect(screen.getByTestId('hl-marker').style.left).toBe('62.5%')
    expect(screen.getByTestId('hl-fill').style.width).toBe('62.5%')
    expect(screen.getByTestId('hl-marker-label')).toHaveTextContent('125%')
    expect(screen.getByRole('img', { name: '125% of your usual week: Building fitness' })).toBeInTheDocument()
  })

  it('caps values over 200% at the end of the bar with "›"', () => {
    show([makeWeek(MONDAYS[6], { total: 900, target: 400 })]) // 225%
    expect(screen.getByTestId('hl-marker').style.left).toBe('100%')
    expect(screen.getByTestId('hl-marker-label')).toHaveTextContent('225% ›')
  })

  it('wide: the four band names under the bar; narrow: only the 80%, 110% and 150% edges', () => {
    widthOf(700)
    const { unmount } = show()
    const names = within(screen.getByTestId('hl-names'))
    for (const n of ['Under your usual', 'Maintaining', 'Building fitness', 'Too much too fast']) expect(names.getByText(n)).toBeInTheDocument()
    expect(screen.queryByTestId('hl-edges')).toBeNull()
    unmount()
    widthOf(300)
    show()
    const edges = within(screen.getByTestId('hl-edges'))
    expect(['80%', '110%', '150%'].map((e) => edges.getByText(e).textContent)).toEqual(['80%', '110%', '150%'])
    expect(screen.queryByTestId('hl-names')).toBeNull()
  })

  it('without a target: "Target after 3 full weeks", no bar and no %', () => {
    show([makeWeek(MONDAYS[7], { total: 150, target: null, partial: true })])
    expect(screen.getByText('Target after 3 full weeks')).toBeInTheDocument()
    expect(screen.getByTestId('hl-of')).toHaveTextContent('no target yet')
    expect(screen.queryByTestId('hl-band')).toBeNull()
  })

  it('shows the seven days and steps through the weeks with ‹ ›', () => {
    show()
    expect(screen.getAllByTestId('hl-day')).toHaveLength(7)
    const nav = within(screen.getByTestId('hl-nav'))
    expect(nav.getByText('This week')).toBeInTheDocument()
    expect(nav.getByRole('button', { name: 'Next week' })).toBeDisabled()
    fireEvent.click(nav.getByRole('button', { name: 'Previous week' }))
    expect(nav.getByText('Dec 14 – Dec 20')).toBeInTheDocument()
    expect(screen.getByText('Week done')).toBeInTheDocument()
    expect(nav.getByRole('button', { name: 'Previous week' })).toBeDisabled()
    fireEvent.click(nav.getByRole('button', { name: 'Next week' }))
    expect(nav.getByText('This week')).toBeInTheDocument()
  })

  it('explains itself: not Google’s number, and a short "How heart load works" with the limits', () => {
    show()
    expect(screen.getByTestId('hl-info')).toHaveTextContent(/Worked out here from your heart rate.*Similar to Google's Cardio Load, but not the same number\./)
    const how = within(screen.getByTestId('hl-how'))
    expect(how.getByText('How heart load works')).toBeInTheDocument()
    expect(how.getByText(/less reliable for strength training/i)).toBeInTheDocument()
  })

  it('day tooltips show the day and its load', () => {
    show()
    fireEvent.mouseEnter(screen.getAllByTestId('hl-day')[0])
    expect(screen.getByRole('tooltip')).toHaveTextContent('Mon, Dec 21Heart load 40')
  })
})

describe('ring laps', () => {
  it('fills one lap to 100%, then a second lap above it', () => {
    expect(ringLaps(null)).toEqual({ lap1: 0, lap2: 0 })
    expect(ringLaps(62)).toEqual({ lap1: 0.62, lap2: 0 })
    expect(ringLaps(100)).toEqual({ lap1: 1, lap2: 0 })
    expect(ringLaps(130).lap1).toBe(1)
    expect(ringLaps(130).lap2).toBeCloseTo(0.3)
    expect(ringLaps(260)).toEqual({ lap1: 1, lap2: 1 })
  })
})
