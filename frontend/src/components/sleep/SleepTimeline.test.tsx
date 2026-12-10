import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { SleepSegment, SleepSummary } from '../../lib/api'
import { NightByNight } from './NightByNight'
import { SleepTimeline } from './SleepTimeline'
import { groupNights } from './sleepModel'
import { hourLabel, hourTicks, rangeLabel } from './timeline'

const seg = (a: string, b: string, stage: string, day = '2026-12-02'): SleepSegment => ({
  start: `${day}T${a}:00+07:00`,
  end: `${day}T${b}:00+07:00`,
  stage,
})

const segments: SleepSegment[] = [
  seg('01:00', '02:00', 'LIGHT'),
  seg('02:00', '02:30', 'DEEP'),
  seg('02:30', '03:00', 'REM'),
  seg('03:00', '03:10', 'AWAKE'),
  seg('03:10', '06:00', 'LIGHT'),
]

describe('SleepTimeline', () => {
  it('renders one block per segment, each in its stage', () => {
    const { container } = render(<SleepTimeline segments={segments} />)
    const blocks = [...container.querySelectorAll('rect[data-stage]')]
    expect(blocks.map((b) => b.getAttribute('data-stage'))).toEqual(['LIGHT', 'DEEP', 'REM', 'AWAKE', 'LIGHT'])
  })

  it('labels the four rows and the hour axis', () => {
    render(<SleepTimeline segments={segments} />)
    for (const label of ['Awake', 'REM', 'Light', 'Deep']) expect(screen.getByText(label)).toBeInTheDocument()
    for (const label of ['1 AM', '2 AM', '3 AM', '4 AM', '5 AM', '6 AM']) expect(screen.getByText(label)).toBeInTheDocument()
  })

  it('summarises start and end in the aria-label and a screen-reader caption', () => {
    render(<SleepTimeline segments={segments} />)
    expect(screen.getByRole('group', { name: 'Sleep stages from 1:00 AM to 6:00 AM' })).toBeInTheDocument()
    expect(screen.getByText(/Sleep stages from 1:00 AM to 6:00 AM: Deep 30m/)).toHaveClass('sr-only')
  })

  it('shows the segment tooltip on hover and on focus', () => {
    render(<SleepTimeline segments={segments} />)
    const deep = screen.getByRole('img', { name: 'Deep · 2:00–2:30 AM (30 min)' })
    fireEvent.mouseEnter(deep)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Deep · 2:00–2:30 AM (30 min)')
    fireEvent.mouseLeave(deep)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    fireEvent.focus(deep)
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
  })

  it('shows an empty state when the night has no stage data', () => {
    const { container } = render(<SleepTimeline segments={[]} />)
    expect(screen.getByText('No stage data for this night.')).toBeInTheDocument()
    expect(container.querySelector('svg')).toBeNull()
  })

  it('handles a night that crosses midnight', () => {
    const { container } = render(
      <SleepTimeline
        segments={[
          seg('23:00', '23:50', 'LIGHT', '2026-12-01'),
          { start: '2026-12-01T23:50:00+07:00', end: '2026-12-02T00:30:00+07:00', stage: 'DEEP' },
        ]}
      />,
    )
    expect(container.querySelectorAll('rect[data-stage]')).toHaveLength(2)
    expect(screen.getByRole('img', { name: 'Deep · 11:50 PM–12:30 AM (40 min)' })).toBeInTheDocument()
    expect(screen.getByText('12 AM')).toBeInTheDocument()
  })
})

describe('timeline helpers', () => {
  it('labels hours and picks 1h or 2h ticks', () => {
    expect(hourLabel(0)).toBe('12 AM')
    expect(hourLabel(14 * 60)).toBe('2 PM')
    expect(hourTicks(60, 4 * 60)).toEqual([60, 120, 180, 240])
    expect(hourTicks(0, 10 * 60)).toEqual([0, 120, 240, 360, 480, 600])
    // A narrow plot (the selected-night column) widens the step so labels don't touch.
    expect(hourTicks(60, 9 * 60, 140)).toEqual([180, 360, 540])
    expect(hourTicks(60, 4 * 60, 600)).toEqual([60, 120, 180, 240])
    expect(rangeLabel(5 * 60 + 41, 6 * 60)).toBe('5:41–6:00 AM')
  })
})

const session = (night_date: string, segs: SleepSegment[]): SleepSummary => ({
  id: night_date,
  night_date,
  start_time: segs[0]?.start ?? `${night_date}T01:00:00+07:00`,
  end_time: segs[segs.length - 1]?.end ?? `${night_date}T07:00:00+07:00`,
  type: 'STAGES',
  duration_minutes: 300,
  asleep_minutes: 280,
  stage_minutes: {},
  segments: segs,
  time_to_bed: null,
  time_in_bed_minutes: 300,
  interruptions: { count: 0, duration_minutes: 0 },
})

describe('NightByNight', () => {
  const dates = ['2026-12-01', '2026-12-02', '2026-12-03']
  const nights = groupNights([
    session('2026-12-02', segments),
    session('2026-12-03', [seg('00:30', '05:30', 'LIGHT', '2026-12-03'), seg('05:30', '06:00', 'DEEP', '2026-12-03')]),
  ])

  it('renders a row per night with its blocks and a legend', () => {
    const { container } = render(<NightByNight dates={dates} nights={nights} selected={null} onSelect={() => {}} />)
    expect(screen.getAllByRole('button')).toHaveLength(3)
    expect(container.querySelectorAll('rect[data-stage]')).toHaveLength(7)
    for (const label of ['Deep', 'REM', 'Light', 'Awake']) expect(screen.getAllByText(label).length).toBeGreaterThan(0)
  })

  it('selects a night on click and on keyboard, and marks the selected row', () => {
    const onSelect = vi.fn()
    render(<NightByNight dates={dates} nights={nights} selected="2026-12-03" onSelect={onSelect} />)
    const rows = screen.getAllByRole('button')
    expect(rows[0]).toHaveAttribute('aria-pressed', 'true') // newest first
    fireEvent.click(screen.getByRole('button', { name: /Wed, Dec 2/ }))
    expect(onSelect).toHaveBeenCalledWith('2026-12-02')
    fireEvent.keyDown(screen.getByRole('button', { name: /Tue, Dec 1/ }), { key: 'Enter' })
    expect(onSelect).toHaveBeenCalledWith('2026-12-01')
  })

  it('shows the night, its asleep time and every stage in one tooltip on hover, focus and tap', () => {
    const rich = groupNights([{ ...session('2026-12-02', segments), asleep_minutes: 290, stage_minutes: { DEEP: 30, REM: 30, LIGHT: 230, AWAKE: 10 } }])
    render(<NightByNight dates={dates} nights={rich} selected={null} onSelect={() => {}} />)
    const row = screen.getByRole('button', { name: /Wed, Dec 2/ })
    fireEvent.mouseEnter(row)
    const tip = screen.getByRole('tooltip')
    expect(tip).toHaveTextContent('Wed, Dec 2')
    expect(tip).toHaveTextContent('Asleep : 4h 50m')
    expect(tip).toHaveTextContent('Deep : 30m')
    expect(tip).toHaveTextContent('Light : 3h 50m')
    fireEvent.mouseLeave(row)
    expect(screen.queryByRole('tooltip')).toBeNull()
    fireEvent.focus(screen.getByRole('button', { name: /Tue, Dec 1/ }))
    expect(screen.getByRole('tooltip')).toHaveTextContent('No sleep recorded')
    fireEvent.click(row)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Wed, Dec 2')
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('says so when no night has stage data', () => {
    render(<NightByNight dates={dates} nights={{}} selected={null} onSelect={() => {}} />)
    expect(screen.getByText(/no stage data for these nights/i)).toBeInTheDocument()
  })
})
