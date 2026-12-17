/* Clickable bars, the zoom in the URL, the zones layer and the workout panel (0.13.x, RA-01/02/05/06). Made-up data only. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation, useNavigationType } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HeartRateDay } from '../../lib/api'
import { localDateKey } from '../../lib/dates'
import { HeartRateDayCard } from './HeartRateDayCard'

const width = vi.hoisted(() => ({ value: 900 }))
vi.mock('../sleep/useElementWidth', () => ({ useElementWidth: () => [{ current: null }, width.value] }))

const today = localDateKey()

const ZONES: HeartRateDay['zones'] = {
  bounds: [
    [120, 133],
    [133, 146],
    [146, 159],
    [159, 172],
    [172, 185],
  ],
  resting: 55,
  resting_date: today,
  max: 185,
  max_source: 'age',
}

/** 70 bpm 6 AM–10 PM; a run 6:00–6:40 PM, a nap 1:00–1:30 PM, sleep until 6:30 AM. */
function makeDay(over: Partial<HeartRateDay> = {}): HeartRateDay {
  const minutes: HeartRateDay['minutes'] = []
  for (let t = 360; t < 1320; t++) {
    const hh = String(Math.floor(t / 60)).padStart(2, '0')
    const mm = String(t % 60).padStart(2, '0')
    minutes.push([`${hh}:${mm}`, t >= 1080 && t < 1120 ? 150 : 70, 60, 160])
  }
  return {
    date: today,
    minutes,
    sleep: [
      { start: '00:00', end: '06:30', kind: 'sleep' },
      { start: '13:00', end: '13:30', kind: 'nap' },
    ],
    workouts: [
      {
        id: 'w1',
        start: '18:00',
        end: '18:40',
        name: 'Evening run',
        type: 'RUNNING',
        hr: { avg: 150, max: 175, zone_minutes: [5, 8, 12, 10, 5], below_minutes: 0, coverage: 1 },
        extras: { distance_km: 5.2, pace_sec_per_km: 330, calories: 410, google_avg_hr: 149, google_zone_minutes: { light: 3, moderate: 10, vigorous: 20, peak: 7 } },
      },
    ],
    zones: ZONES,
    resting_hr: 55,
    waking_window: { start: '06:00', end: '22:00' },
    dips: [],
    quietest_awake: null,
    minute_detail: 'present',
    last_synced: null,
    ...over,
  }
}

function stubApi(day: HeartRateDay) {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => day })))
}
function Where() {
  const l = useLocation()
  const nav = useNavigationType()
  return (
    <>
      <output data-testid="where">{l.pathname + l.search}</output>
      <output data-testid="nav">{nav}</output>
    </>
  )
}
function renderCard(path = '/vitals') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <HeartRateDayCard />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}
const ready = () => screen.findByTestId('hr-chart')
const where = () => screen.getByTestId('where').textContent
const zoomText = () => screen.getByTestId('hr-zoom-text').textContent ?? ''
const bar = (kind: string, root: 'hr-chart' | 'hr-overview' = 'hr-chart') => {
  const id = root === 'hr-chart' ? 'hr-bar' : 'hr-ov-bar'
  const all = within(screen.getByTestId(root === 'hr-chart' ? 'hr-chart' : 'hr-overview')).getAllByTestId(id)
  return all.find((b) => b.getAttribute('data-kind') === kind)!
}
const zonesChip = () => screen.getByRole('button', { name: 'Zones' })
const line = () => screen.getAllByTestId('hr-line')[0]

beforeEach(() => {
  width.value = 900
  localStorage.clear()
  stubApi(makeDay())
})
afterEach(() => vi.unstubAllGlobals())

describe('clickable bars (RA-01)', () => {
  it('a workout bar zooms to it plus the margin, names it, and replaces the URL', async () => {
    renderCard()
    await ready()
    expect(where()).toBe('/vitals')
    fireEvent.click(bar('workout'))
    expect(zoomText()).toContain('Zoomed: Evening run · 6:00–6:40 PM')
    expect(where()).toBe('/vitals?from=17:55&to=18:45')
    expect(screen.getByTestId('nav')).toHaveTextContent('REPLACE')
  })

  it('a nap bar and the sleep bar zoom too; sleep moves the range to 24 hours', async () => {
    renderCard()
    await ready()
    fireEvent.click(bar('nap'))
    expect(zoomText()).toContain('Zoomed: Nap · 1:00–1:30 PM')
    expect(where()).toBe('/vitals?from=12:55&to=13:35')
    expect(screen.getByRole('button', { name: 'Waking hours' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    fireEvent.click(bar('sleep'))
    expect(zoomText()).toContain('Zoomed: Asleep · ')
    expect(screen.getByRole('button', { name: '24 hours' })).toHaveAttribute('aria-pressed', 'true')
    expect(where()).toBe('/vitals?from=00:00&to=07:09')
  })

  it('the overview strip bars are clickable as well', async () => {
    renderCard()
    await ready()
    fireEvent.click(bar('workout', 'hr-overview'))
    expect(zoomText()).toContain('Zoomed: Evening run')
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    fireEvent.click(bar('nap', 'hr-overview'))
    expect(zoomText()).toContain('Zoomed: Nap')
  })

  it('bars are keyboard buttons: Tab stop, Enter and Space open them, and the hit area is at least 24px tall', async () => {
    renderCard()
    await ready()
    const w = bar('workout')
    expect(w).toHaveAttribute('role', 'button')
    expect(w).toHaveAttribute('tabindex', '0')
    expect(w).toHaveAccessibleName(/Evening run · 6:00–6:40 PM/)
    expect(Number(w.querySelector('rect')!.getAttribute('height'))).toBeGreaterThanOrEqual(24)
    expect(Number(bar('workout', 'hr-overview').querySelector('rect')!.getAttribute('height'))).toBeGreaterThanOrEqual(24)
    fireEvent.keyDown(w, { key: 'Enter' })
    expect(zoomText()).toContain('Zoomed: Evening run')
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    expect(zoomText()).not.toContain('Zoomed')
    fireEvent.keyDown(bar('nap'), { key: ' ' })
    expect(zoomText()).toContain('Zoomed: Nap')
  })

  it('the hover tooltip says it zooms; a hidden layer hides its bars', async () => {
    renderCard()
    await ready()
    fireEvent.pointerEnter(bar('workout'))
    expect(screen.getByRole('tooltip')).toHaveTextContent('Evening run · 6:00–6:40 PM · click to zoom in')
    fireEvent.click(within(screen.getByRole('group', { name: 'Show on chart' })).getByRole('button', { name: 'Naps' }))
    expect(within(screen.getByTestId('hr-chart')).queryAllByTestId('hr-bar').some((b) => b.getAttribute('data-kind') === 'nap')).toBe(false)
  })

  it('Whole day clears a deeper zoom stack and the URL', async () => {
    renderCard()
    await ready()
    fireEvent.click(bar('nap'))
    fireEvent.click(bar('workout', 'hr-overview'))
    expect(where()).toBe('/vitals?from=17:55&to=18:45')
    fireEvent.click(screen.getByRole('button', { name: 'Whole day' }))
    expect(where()).toBe('/vitals')
    expect(screen.getByTestId('nav')).toHaveTextContent('REPLACE')
  })
})

describe('zoom in the URL (RA-02)', () => {
  it('opens already zoomed on a workout, with the panel', async () => {
    renderCard('/vitals?from=17:55&to=18:45')
    await ready()
    expect(zoomText()).toContain('Zoomed: Evening run · 6:00–6:40 PM')
    expect(screen.getByTestId('wo-panel')).toBeInTheDocument()
    expect(where()).toBe('/vitals?from=17:55&to=18:45')
  })

  it.each([
    ['reversed', '18:45', '17:55'],
    ['equal', '10:00', '10:00'],
    ['not a time', 'abc', '18:45'],
    ['out of range', '25:00', '26:00'],
  ])('ignores %s values and opens the whole day', async (_n, from, to) => {
    renderCard(`/vitals?from=${from}&to=${to}`)
    await ready()
    expect(zoomText()).not.toContain('Zoomed')
    await waitFor(() => expect(where()).toBe('/vitals'))
  })

  it('a range outside the waking window switches to 24 hours', async () => {
    renderCard('/vitals?from=02:00&to=03:00')
    await ready()
    expect(screen.getByRole('button', { name: '24 hours' })).toHaveAttribute('aria-pressed', 'true')
    expect(zoomText()).toContain('Zoomed: 2:00–3:00 AM')
    expect(where()).toBe('/vitals?from=02:00&to=03:00')
  })

  it('keeps other params, and panning and Back keep the URL in step', async () => {
    renderCard(`/vitals?day=${today}&from=17:55&to=18:45`)
    const chart = await ready()
    chart.focus()
    fireEvent.keyDown(chart, { key: 'ArrowLeft' })
    expect(where()).toMatch(new RegExp(`^/vitals\\?day=${today}&from=17:\\d\\d&to=18:\\d\\d$`))
    expect(where()).not.toContain('from=17:55')
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    expect(where()).toBe(`/vitals?day=${today}`)
  })
})

describe('zones layer (D-A5, RA-06)', () => {
  it('is off on the whole day and on at a workout; the line turns ink and the amber tint goes', async () => {
    renderCard()
    await ready()
    expect(zonesChipOn(false)).toBe(true)
    expect(screen.queryByTestId('hr-zone-3')).not.toBeInTheDocument()
    expect(line().getAttribute('style')).toContain('stroke: var(--c-heart)')
    expect(screen.getByTestId('hr-workout')).toBeInTheDocument()
    expect(screen.queryByTestId('hr-zones-note')).not.toBeInTheDocument()

    fireEvent.click(bar('workout'))
    expect(zonesChipOn(true)).toBe(true)
    for (const k of [1, 2, 3, 4, 5]) expect(screen.getByTestId(`hr-zone-label-${k}`)).toHaveTextContent(`Z${k}`)
    expect(line().getAttribute('style')).toContain('stroke: var(--fg)')
    expect(line()).toHaveAttribute('data-ink', 'true')
    expect(screen.queryByTestId('hr-workout')).not.toBeInTheDocument() // the full-height tint
    expect(bar('workout')).toBeInTheDocument() // the strip on top stays
    const note = screen.getByTestId('hr-zones-note')
    expect(note).toHaveTextContent('Zones from your resting heart rate (55 bpm) and a max of 185 bpm (estimated from your age). Set your own in Settings.')
    expect(within(note).getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings#sec-health')
  })

  it('a nap view is not automatic: zones stay off', async () => {
    renderCard()
    await ready()
    fireEvent.click(bar('nap'))
    expect(zonesChipOn(false)).toBe(true)
    expect(screen.queryByTestId('wo-panel')).not.toBeInTheDocument()
  })

  it('a tap lasts for this view only: any view change returns to automatic', async () => {
    renderCard()
    await ready()
    // tap on at the whole day
    fireEvent.click(zonesChip())
    expect(zonesChipOn(true)).toBe(true)
    // another view: back to automatic (off at a nap)
    fireEvent.click(bar('nap'))
    expect(zonesChipOn(false)).toBe(true)
    // the workout: automatic on; tap it off
    fireEvent.click(bar('workout', 'hr-overview'))
    expect(zonesChipOn(true)).toBe(true)
    fireEvent.click(zonesChip())
    expect(zonesChipOn(false)).toBe(true)
    expect(line().getAttribute('style')).toContain('stroke: var(--c-heart)')
    expect(screen.getByTestId('wo-panel')).toBeInTheDocument() // the panel isn't tied to the layer
    // Back, then the workout again: automatic on again, the tap is gone
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    fireEvent.click(bar('workout'))
    expect(zonesChipOn(true)).toBe(true)
    // tapped off, then Whole day, then the same workout again
    fireEvent.click(zonesChip())
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    fireEvent.click(bar('workout'))
    expect(zonesChipOn(true)).toBe(true)
    // a range switch resets too
    fireEvent.click(zonesChip())
    fireEvent.click(screen.getByRole('button', { name: '24 hours' }))
    fireEvent.click(zonesChip())
    expect(zonesChipOn(true)).toBe(true)
    // and the layers saved in localStorage never include zones
    expect(Object.keys(JSON.parse(localStorage.getItem('fp-hr-layers') ?? '{}'))).not.toContain('zones')
  })

  it('no zones (null): no chip, no bands, but the panel still opens', async () => {
    stubApi(makeDay({ zones: null }))
    renderCard()
    await ready()
    expect(screen.queryByRole('button', { name: 'Zones' })).not.toBeInTheDocument()
    fireEvent.click(bar('workout'))
    expect(screen.queryByTestId('hr-zone-1')).not.toBeInTheDocument()
    expect(line().getAttribute('style')).toContain('stroke: var(--c-heart)')
    expect(screen.getByTestId('wo-panel')).toBeInTheDocument()
  })

  it('phone: a Zones row in the Layers sheet, labels inside the plot', async () => {
    width.value = 400
    renderCard('/vitals?from=17:55&to=18:45')
    await ready()
    expect(screen.queryByTestId('zones-chip')).not.toBeInTheDocument()
    expect(screen.getByTestId('hr-zone-label-5')).toHaveAttribute('text-anchor', 'end')
    fireEvent.click(screen.getByRole('button', { name: /Layers · 5/ }))
    const sw = within(screen.getByRole('dialog', { name: 'Show on chart' })).getByRole('switch', { name: 'Zones' })
    expect(sw).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(sw)
    expect(sw).toHaveAttribute('aria-checked', 'false')
    expect(screen.queryByTestId('hr-zone-1')).not.toBeInTheDocument()
  })
})

function zonesChipOn(on: boolean) {
  return screen.getByTestId('zones-chip').getAttribute('aria-pressed') === String(on)
}

describe('workout panel in the card', () => {
  it('shows the figures and zone rows with Z5 on top, and disappears when zoomed away', async () => {
    renderCard()
    await ready()
    expect(screen.queryByTestId('wo-panel')).not.toBeInTheDocument()
    fireEvent.click(bar('workout'))
    const panel = within(screen.getByTestId('wo-panel'))
    expect(panel.getByRole('heading', { name: 'Evening run' })).toBeInTheDocument()
    expect(panel.getByText('Average').nextSibling).toHaveTextContent('150 bpm')
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    expect(screen.queryByTestId('wo-panel')).not.toBeInTheDocument()
  })
})
