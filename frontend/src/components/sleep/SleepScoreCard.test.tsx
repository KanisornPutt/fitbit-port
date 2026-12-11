import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { SleepScoreCard } from './SleepScoreCard'
import { makeQuality } from './qualityFixtures'

const renderCard = (q: Parameters<typeof SleepScoreCard>[0]['quality'], date: string | null = '2026-12-11') =>
  render(
    <MemoryRouter>
      <SleepScoreCard date={date} quality={q} />
    </MemoryRouter>,
  )

describe('SleepScoreCard', () => {
  it('shows the score dial, the band and a bar per part', () => {
    renderCard(makeQuality())
    expect(screen.getByRole('heading', { name: /sleep score · fri, dec 11/i })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /sleep score 80 of 100, good/i })).toBeInTheDocument()
    expect(screen.getByText('Good', { selector: 'span' })).toBeInTheDocument()
    const list = screen.getByRole('list', { name: /points kept per part/i })
    expect(list.querySelectorAll('li')).toHaveLength(5)
    expect(list).toHaveTextContent('Regularity')
    expect(list).toHaveTextContent('1/10')
  })

  it('names what cost the most points and shows the good-change note', () => {
    renderCard(makeQuality())
    expect(screen.getByText(/most points lost/i).closest('p')).toHaveTextContent('regularity (bed 2h 40m earlier than your usual), and continuity')
    expect(screen.getByTestId('bedtime-note')).toHaveTextContent('Going to bed earlier is a good change.')
  })

  it('shows the before-10-PM warning instead, and nothing when there is no note', () => {
    const { unmount } = renderCard(makeQuality({ bedtime_note: 'before_10pm' }))
    expect(screen.getByTestId('bedtime-note')).toHaveTextContent('Earlier than 10 PM.')
    unmount()
    renderCard(makeQuality({ bedtime_note: null }))
    expect(screen.queryByTestId('bedtime-note')).not.toBeInTheDocument()
  })

  it('links to the birth date in Settings only while the default age group is used', () => {
    const { unmount } = renderCard(makeQuality())
    expect(screen.getByText(/judged against adult \(26–64\) standards/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /set your birth date/i })).toHaveAttribute('href', '/settings#sec-health')
    unmount()
    renderCard(makeQuality({ age_group_source: 'birth_date' }))
    expect(screen.queryByRole('link', { name: /birth date/i })).not.toBeInTheDocument()
  })

  it('leaves a part with no data as a dash', () => {
    renderCard(makeQuality({ parts: makeQuality().parts.map((p) => (p.key === 'restoration' ? { ...p, points: null } : p)) }))
    const li = screen.getByRole('list', { name: /points kept/i }).querySelectorAll('li')[2]
    expect(li).toHaveTextContent('Restoration')
    expect(li).toHaveTextContent('—')
  })

  it('says why there is no score for a night without quality, and for no night', () => {
    const { unmount } = renderCard(null)
    expect(screen.getByText('No score for this night')).toBeInTheDocument()
    unmount()
    renderCard(undefined, null)
    expect(screen.getByText('Pick a night')).toBeInTheDocument()
  })

  it('uses ink, not red, for the Low band', () => {
    renderCard(makeQuality({ score: 52, band: 'Low' }))
    const chip = screen.getByText('Low', { selector: 'span' })
    expect(chip.className).toContain('text-ink-text')
    expect(chip.className).not.toMatch(/attention|red/)
  })
})
