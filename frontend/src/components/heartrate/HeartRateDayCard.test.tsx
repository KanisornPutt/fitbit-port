import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HeartRateDay } from '../../lib/api'
import { formatDay, localDateKey } from '../../lib/dates'
import { addDays } from '../vitals/chartMath'
import { LAYERS_KEY } from './hrModel'
import { HeartRateDayCard } from './HeartRateDayCard'

const width = vi.hoisted(() => ({ value: 900 }))
vi.mock('../sleep/useElementWidth', () => ({ useElementWidth: () => [{ current: null }, width.value] }))

const today = localDateKey()

/** Made-up numbers: 70 bpm all day 6 AM–10 PM, a 30-minute gap at noon, one low minute at 3 PM. */
function makeDay(date: string, over: Partial<HeartRateDay> = {}): HeartRateDay {
  const minutes: HeartRateDay['minutes'] = []
  for (let t = 360; t < 1320; t++) {
    if (t >= 720 && t < 750) continue
    const hh = String(Math.floor(t / 60)).padStart(2, '0')
    const mm = String(t % 60).padStart(2, '0')
    minutes.push(t === 900 ? [`${hh}:${mm}`, 50, 48, 52] : [`${hh}:${mm}`, 70, 68, 72])
  }
  return {
    date,
    minutes,
    sleep: [
      { start: '00:00', end: '06:30', kind: 'sleep' },
      { start: '13:00', end: '13:30', kind: 'nap' },
    ],
    workouts: [{ start: '18:00', end: '18:40', name: 'Run' }],
    resting_hr: 55,
    waking_window: { start: '06:00', end: '22:00' },
    dips: [{ start: '14:40', end: '15:10', avg: 64, around: 71, drop: 7 }],
    quietest_awake: { start: '10:00', end: '10:30', avg: 62 },
    minute_detail: 'present',
    last_synced: '2026-12-16T07:30:00Z',
    ...over,
  }
}

let fetched: string[] = []
function stubApi(per: (date: string) => HeartRateDay | Response = (d) => makeDay(d)) {
  fetched = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      fetched.push(url)
      const date = new URL(url, 'http://x').searchParams.get('date') ?? ''
      const r = per(date)
      if (r instanceof Response) return r
      return { ok: true, json: async () => r }
    }),
  )
}

function Where() {
  const l = useLocation()
  return <output data-testid="where">{l.pathname + l.search}</output>
}
function renderCard(path = '/vitals') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const tree = (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <HeartRateDayCard />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>
  )
  const r = render(tree)
  return { ...r, again: () => r.rerender(tree) }
}
const ready = () => screen.findByTestId('hr-chart')
const where = () => screen.getByTestId('where').textContent
const zoomText = () => screen.getByTestId('hr-zoom-text').textContent ?? ''

beforeEach(() => {
  width.value = 900
  localStorage.clear()
  stubApi()
})
afterEach(() => vi.unstubAllGlobals())

describe('Heart rate through the day (RD-06)', () => {
  it('shows today by default with figures, the chart, the overview and a text summary', async () => {
    renderCard()
    await ready()
    expect(screen.getByRole('heading', { name: 'Heart rate through the day' })).toBeInTheDocument()
    expect(screen.getByTestId('hr-day-label')).toHaveTextContent('Today')
    expect(fetched[0]).toBe(`/api/heart-rate/day?date=${today}`)
    const figs = within(screen.getByTestId('hr-figures'))
    expect(figs.getByText('Average').nextSibling).toHaveTextContent('70 bpm')
    expect(figs.getByText('Lowest').nextSibling).toHaveTextContent('66 at 3:00 PM')
    expect(figs.getByText('Resting').nextSibling).toHaveTextContent('55 bpm')
    expect(screen.getByTestId('hr-overview')).toBeInTheDocument()
    const summary = screen.getByRole('img', { name: /^Heart rate, 6:00 AM–10:00 PM/ })
    expect(summary.getAttribute('aria-label')).toMatch(/Lowest 66 bpm at 3:00 PM.*Dips while awake: 2:40–3:10 PM/)
    // default: waking hours, 5-minute averages
    expect(screen.getByRole('button', { name: 'Waking hours' })).toHaveAttribute('aria-pressed', 'true')
    expect(zoomText()).toBe('5-minute averages')
  })

  it('has its own loading and error states', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
    const { unmount } = renderCard()
    expect(screen.getByText('Loading heart rate…')).toBeInTheDocument()
    unmount()
    stubApi(() => new Response('{}', { status: 500 }))
    renderCard()
    expect(await screen.findByText("Couldn't load heart rate")).toBeInTheDocument()
  })

  it('range switch: 24 hours widens the chart', async () => {
    renderCard()
    await ready()
    fireEvent.click(screen.getByRole('button', { name: '24 hours' }))
    expect(screen.getByRole('img', { name: /^Heart rate, 12:00 AM–12:00 AM/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '24 hours' })).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('Auto detail and zoom (D-H2, D-H4)', () => {
  it('Auto switches to every minute when the zoom is 180 minutes or less; 5 min forces slots back', async () => {
    renderCard()
    await ready()
    expect(zoomText()).toBe('5-minute averages')
    fireEvent.click(screen.getByText('3 PM', { selector: 'text' })) // hour label: zoom to 3-4 PM
    expect(zoomText()).toContain('Zoomed: 3:00–4:00 PM')
    expect(zoomText()).toContain('every minute')
    fireEvent.click(screen.getByRole('button', { name: '5 min' }))
    expect(zoomText()).toContain('5-minute averages')
    fireEvent.click(screen.getByRole('button', { name: '1 min' }))
    expect(zoomText()).toContain('every minute')
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    expect(zoomText()).toBe('Every minute') // forced 1 min stays
    expect(screen.queryByRole('button', { name: 'Zoom out' })).not.toBeInTheDocument()
  })

  it('drag on the chart zooms, double-click resets', async () => {
    renderCard()
    const chart = await ready()
    const svg = chart.querySelector('svg')!
    // jsdom has no layout: clientX is used as the svg x. plot is x 36..836 for 6:00 AM..10:00 PM.
    fireEvent.pointerDown(svg, { clientX: 36, pointerId: 1 })
    fireEvent.pointerMove(svg, { clientX: 436, pointerId: 1 })
    expect(screen.getByTestId('hr-selection')).toBeInTheDocument()
    fireEvent.pointerUp(svg, { clientX: 436, pointerId: 1 })
    expect(zoomText()).toContain('Zoomed: 6:00 AM–2:00 PM')
    fireEvent.doubleClick(svg)
    expect(zoomText()).toBe('5-minute averages')
  })

  it('keyboard: + and − zoom around the middle, arrows pan', async () => {
    renderCard()
    const chart = await ready()
    chart.focus()
    expect(chart).toHaveFocus()
    fireEvent.keyDown(chart, { key: '+' })
    expect(zoomText()).toContain('Zoomed: 10:00 AM–6:00 PM')
    fireEvent.keyDown(chart, { key: 'ArrowRight' })
    expect(zoomText()).toContain('Zoomed: 12:00–8:00 PM')
    fireEvent.keyDown(chart, { key: 'ArrowLeft' })
    fireEvent.keyDown(chart, { key: '-' })
    expect(zoomText()).toBe('5-minute averages')
  })

  it('overview: drag zooms to that range; a tap centres 120 minutes (the current width when zoomed)', async () => {
    renderCard()
    await ready()
    const ov = screen.getByTestId('hr-overview')
    fireEvent.pointerDown(ov, { clientX: 436, pointerId: 1 })
    fireEvent.pointerUp(ov, { clientX: 436, pointerId: 1 })
    expect(zoomText()).toContain('Zoomed: 1:00–3:00 PM')
    expect(screen.getByTestId('hr-ov-window')).toBeInTheDocument()
    fireEvent.pointerDown(ov, { clientX: 136, pointerId: 1 })
    fireEvent.pointerUp(ov, { clientX: 636, pointerId: 1 })
    expect(zoomText()).toContain('Zoomed: 8:00 AM–6:00 PM') // a dragged range replaces the zoom
  })

  it('zoom is kept when stepping days and reset by the range switch', async () => {
    renderCard()
    await ready()
    fireEvent.click(screen.getByText('3 PM', { selector: 'text' }))
    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }))
    await waitFor(() => expect(fetched).toContain(`/api/heart-rate/day?date=${addDays(today, -1)}`))
    await waitFor(() => expect(screen.getByTestId('hr-day-label')).toHaveTextContent(formatDay(addDays(today, -1))))
    expect(zoomText()).toContain('Zoomed: 3:00–4:00 PM')
    fireEvent.click(screen.getByRole('button', { name: '24 hours' }))
    expect(zoomText()).not.toContain('Zoomed')
  })
})

describe('Day stepping and the URL (D-H4)', () => {
  it('arrows step back and forward and stop at today; Today jumps back; the day is in the URL', async () => {
    renderCard()
    await ready()
    const next = screen.getByRole('button', { name: 'Next day' })
    expect(next).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Today' })).not.toBeInTheDocument()
    expect(where()).toBe('/vitals')
    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }))
    expect(where()).toBe(`/vitals?day=${addDays(today, -1)}`)
    expect(screen.getByRole('button', { name: 'Next day' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Today' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next day' }))
    expect(where()).toBe(`/vitals?day=${addDays(today, -1)}`)
    fireEvent.click(screen.getByRole('button', { name: 'Next day' }))
    expect(where()).toBe('/vitals')
    expect(screen.getByRole('button', { name: 'Next day' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }))
    fireEvent.click(screen.getByRole('button', { name: 'Today' }))
    expect(where()).toBe('/vitals')
  })

  it('opens on the day in ?day= and ignores a future or malformed one', async () => {
    const day = addDays(today, -5)
    const { unmount } = renderCard(`/vitals?day=${day}`)
    await ready()
    expect(fetched[0]).toBe(`/api/heart-rate/day?date=${day}`)
    expect(screen.getByTestId('hr-day-label')).toHaveTextContent(formatDay(day))
    unmount()
    renderCard(`/vitals?day=${addDays(today, 3)}`)
    await ready()
    expect(fetched[fetched.length - 1]).toBe(`/api/heart-rate/day?date=${today}`)
    expect(screen.getByTestId('hr-day-label')).toHaveTextContent('Today')
  })

  it('"Updated at" shows on today only, from last_synced in Bangkok time', async () => {
    renderCard()
    await ready()
    expect(screen.getByTestId('hr-updated')).toHaveTextContent('Updated at 2:30 PM')
    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }))
    await waitFor(() => expect(screen.getByTestId('hr-day-label')).toHaveTextContent(formatDay(addDays(today, -1))))
    expect(screen.queryByTestId('hr-updated')).not.toBeInTheDocument()
  })
})

describe('Dips and the quietest stretch (D-H5)', () => {
  it('writes the dips note, and says so when there are none', async () => {
    const { unmount } = renderCard()
    await ready()
    const notes = screen.getByTestId('hr-notes')
    expect(notes).toHaveTextContent('Dips while awake: 2:40–3:10 PM (7 bpm below the level around it)')
    expect(notes).toHaveTextContent('A dip can mean sleepy, sitting still or just calm.')
    expect(screen.getAllByTestId('hr-dip')).toHaveLength(1)
    expect(screen.getByText('−7')).toBeInTheDocument()
    unmount()
    stubApi((d) => makeDay(d, { dips: [] }))
    renderCard()
    await ready()
    expect(screen.getByTestId('hr-notes')).toHaveTextContent('No clear dips while awake on this day.')
  })
})

describe('Layer control (D-H3)', () => {
  it('full width: chips with the defaults; hiding a kind removes it from chart, overview and notes; remembered', async () => {
    const { unmount } = renderCard()
    await ready()
    const chips = within(screen.getByRole('group', { name: 'Show on chart' }))
    const on = (n: string) => chips.getByRole('button', { name: n }).getAttribute('aria-pressed')
    expect([on('Asleep'), on('Naps'), on('Workouts'), on('Dips'), on('Quietest awake stretch')]).toEqual(['true', 'true', 'true', 'true', 'false'])
    expect(screen.queryByRole('button', { name: /^Layers/ })).not.toBeInTheDocument()
    expect(screen.getByTestId('hr-sleep')).toBeInTheDocument()
    expect(screen.getByTestId('hr-nap')).toBeInTheDocument()
    expect(screen.getByTestId('hr-ov-sleep')).toBeInTheDocument()

    fireEvent.click(chips.getByRole('button', { name: 'Workouts' }))
    expect(screen.queryByTestId('hr-workout')).not.toBeInTheDocument()
    expect(screen.queryByTestId('hr-ov-workout')).not.toBeInTheDocument()
    fireEvent.click(chips.getByRole('button', { name: 'Dips' }))
    expect(screen.queryByTestId('hr-dip')).not.toBeInTheDocument()
    expect(screen.queryByTestId('hr-ov-dip')).not.toBeInTheDocument()
    expect(screen.queryByText(/Dips while awake|No clear dips/)).not.toBeInTheDocument()
    fireEvent.click(chips.getByRole('button', { name: 'Naps' }))
    expect(screen.queryByTestId('hr-nap')).not.toBeInTheDocument()
    expect(screen.getByTestId('hr-sleep')).toBeInTheDocument()
    fireEvent.click(chips.getByRole('button', { name: 'Asleep' }))
    expect(screen.queryByTestId('hr-sleep')).not.toBeInTheDocument()
    fireEvent.click(chips.getByRole('button', { name: 'Quietest awake stretch' }))
    expect(screen.getByTestId('hr-quiet')).toBeInTheDocument()
    expect(screen.getByTestId('hr-ov-quiet')).toBeInTheDocument()
    expect(screen.getByTestId('hr-notes')).toHaveTextContent('Quietest stretch while awake: 10:00–10:30 AM, about 62 bpm.')
    expect(JSON.parse(localStorage.getItem(LAYERS_KEY)!)).toEqual({ sleep: false, nap: false, work: false, dip: false, quiet: true })

    // a reload: the choices are still there
    unmount()
    renderCard()
    await ready()
    const again = within(screen.getByRole('group', { name: 'Show on chart' }))
    expect(again.getByRole('button', { name: 'Workouts' })).toHaveAttribute('aria-pressed', 'false')
    expect(again.getByRole('button', { name: 'Quietest awake stretch' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByTestId('hr-workout')).not.toBeInTheDocument()
  })

  it('under 560px: a "Layers · 4" button and a bottom sheet; no chips', async () => {
    width.value = 400
    renderCard()
    await ready()
    expect(screen.queryByTestId('layer-chips')).not.toBeInTheDocument()
    const btn = screen.getByRole('button', { name: /Layers · 4/ })
    fireEvent.click(btn)
    const dialog = screen.getByRole('dialog', { name: 'Show on chart' })
    const sw = within(dialog).getAllByRole('switch')
    expect(sw.map((s) => s.getAttribute('aria-checked'))).toEqual(['true', 'true', 'true', 'true', 'false'])
    expect(within(dialog).getByRole('button', { name: 'Done' })).toHaveFocus()
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Workouts' }))
    expect(within(dialog).getByRole('switch', { name: 'Workouts' })).toHaveAttribute('aria-checked', 'false')
    expect(screen.queryByTestId('hr-workout')).not.toBeInTheDocument()
    fireEvent.keyDown(within(dialog).getByRole('switch', { name: 'Workouts' }), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Layers · 3/ })).toHaveFocus()
    // Done closes too
    fireEvent.click(screen.getByRole('button', { name: /Layers · 3/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem(LAYERS_KEY)!).work).toBe(false)
  })

  it('the resting line is labelled at full width and unlabelled under 560px', async () => {
    const { unmount } = renderCard()
    await ready()
    expect(screen.getByTestId('hr-resting-label')).toHaveTextContent('resting 55')
    unmount()
    width.value = 400
    renderCard()
    await ready()
    expect(screen.getByTestId('hr-resting-line')).toBeInTheDocument()
    expect(screen.queryByTestId('hr-resting-label')).not.toBeInTheDocument()
  })
})

describe('Days with no minute data (D-H8)', () => {
  it('says the minute detail was freed, and the arrows still work', async () => {
    stubApi((d) => makeDay(d, { minutes: [], minute_detail: 'freed' }))
    renderCard()
    expect(await screen.findByText('No minute-by-minute heart rate for this day (minute detail was freed).')).toBeInTheDocument()
    expect(screen.queryByTestId('hr-chart')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }))
    expect(where()).toBe(`/vitals?day=${addDays(today, -1)}`)
  })

  it('says there is none when nothing was ever stored', async () => {
    stubApi((d) => makeDay(d, { minutes: [], minute_detail: 'none' }))
    renderCard()
    expect(await screen.findByText('No minute-by-minute heart rate for this day.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next day' })).toBeDisabled()
  })
})

describe('Tooltip', () => {
  it('shows the slot range, average, low and high on a tap', async () => {
    renderCard()
    const chart = await ready()
    const svg = chart.querySelector('svg')!
    // x for 10:02 AM in 6:00 AM–10:00 PM: 36 + 242/960*800
    const x = 36 + (242 / 960) * 800
    await act(async () => {
      fireEvent.pointerDown(svg, { clientX: x, pointerId: 1 })
      fireEvent.pointerUp(svg, { clientX: x, pointerId: 1 })
    })
    const tip = screen.getByRole('tooltip')
    expect(tip).toHaveTextContent('10:00–10:05 AM')
    expect(tip).toHaveTextContent('Average : 70 bpm')
    expect(tip).toHaveTextContent('Low : 68')
    expect(tip).toHaveTextContent('High : 72')
  })
})
