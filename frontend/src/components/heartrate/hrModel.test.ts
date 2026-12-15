import { afterEach, describe, expect, it } from 'vitest'
import type { HeartRateDay } from '../../lib/api'
import {
  DEFAULT_LAYERS,
  LAYERS_KEY,
  type Minute,
  bucketize,
  centredSpan,
  chartSummary,
  clampSpan,
  clockMin,
  dayModel,
  dipsNote,
  effectiveZoom,
  figures,
  lineSegments,
  loadLayers,
  pan,
  saveLayers,
  stepFor,
  zoomIn,
} from './hrModel'

const min = (t: number, a: number, mn = a - 2, mx = a + 2): Minute => ({ t, a, mn, mx })

afterEach(() => localStorage.clear())

describe('5-minute buckets (D-H2)', () => {
  it('averages the minute averages, takes the lowest low and the highest high, and keeps the slot start', () => {
    const bs = bucketize([min(600, 70, 68, 72), min(601, 72, 70, 80), min(603, 71), min(605, 60, 58, 61)], 600, 660, 5)
    expect(bs).toHaveLength(2)
    expect(bs[0]).toMatchObject({ start: 600, t: 602.5, mn: 68, mx: 80, n: 3 })
    expect(bs[0].a).toBeCloseTo(71)
    expect(bs[1]).toMatchObject({ start: 605, a: 60, n: 1 })
  })

  it('leaves out minutes outside the range and keeps one slot per minute at step 1', () => {
    const bs = bucketize([min(599, 80), min(600, 70), min(601, 71), min(660, 90)], 600, 660, 1)
    expect(bs.map((b) => b.start)).toEqual([600, 601])
  })

  it('breaks the line at a gap of 10 minutes or more, not at a shorter one', () => {
    const run = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => min(from + i, 70))
    // minute view: 10 missing minutes breaks, 9 does not
    expect(lineSegments(bucketize([...run(600, 605), ...run(616, 620)], 600, 700, 1), 1)).toHaveLength(2)
    expect(lineSegments(bucketize([...run(600, 605), ...run(615, 620)], 600, 700, 1), 1)).toHaveLength(1)
    // 5-minute view: one missing slot stays joined, two missing slots break
    expect(lineSegments(bucketize([...run(600, 604), ...run(610, 614)], 600, 700, 5), 5)).toHaveLength(1)
    expect(lineSegments(bucketize([...run(600, 604), ...run(615, 619)], 600, 700, 5), 5)).toHaveLength(2)
  })
})

describe('detail (D-H2)', () => {
  it('Auto is every minute up to 180 minutes, else 5 minutes; the switch forces either', () => {
    expect(stepFor('auto', 180)).toBe(1)
    expect(stepFor('auto', 181)).toBe(5)
    expect(stepFor('1', 960)).toBe(1)
    expect(stepFor('5', 30)).toBe(5)
  })
})

describe('zoom', () => {
  const full: [number, number] = [360, 1320]
  it('keeps a zoom inside the next day’s range and drops one that no longer fits', () => {
    expect(effectiveZoom([[400, 500]], full)).toEqual([400, 500])
    expect(effectiveZoom([[300, 500]], full)).toEqual([360, 500])
    expect(effectiveZoom([[0, 300]], full)).toBeNull()
    expect(effectiveZoom([], full)).toBeNull()
    expect(effectiveZoom([[0, 1440]], full)).toBeNull()
  })
  it('never narrower than 5 minutes, and stays in range', () => {
    expect(clampSpan(600, 601, full)).toEqual([600, 605])
    expect(clampSpan(1318, 1319, full)).toEqual([1315, 1320])
    expect(centredSpan(100, 120, full)).toEqual([360, 480])
    expect(centredSpan(840, 120, full)).toEqual([780, 900])
  })
  it('+ halves around the middle; arrows slide by a quarter and stop at the ends', () => {
    expect(zoomIn([600, 840])).toEqual([660, 780])
    expect(pan([600, 840], 1, full)).toEqual([660, 900])
    expect(pan([1200, 1320], 1, full)).toEqual([1200, 1320])
  })
})

describe('figures and words', () => {
  it('average over the visible minutes; lowest and highest slots with their start', () => {
    const mins = [min(600, 70), min(601, 70), min(605, 60), min(606, 60), min(610, 90)]
    const bs = bucketize(mins, 600, 660, 5)
    const f = figures(mins, bs, 600, 660)!
    expect(f.avg).toBeCloseTo(70)
    expect(f.low.start).toBe(605)
    expect(f.high.start).toBe(610)
    expect(figures(mins, [], 600, 660)).toBeNull()
  })
  it('formats minutes and dips', () => {
    expect(clockMin(870)).toBe('2:30 PM')
    expect(clockMin(0)).toBe('12:00 AM')
    expect(dipsNote([])).toBeNull()
    expect(dipsNote([{ s: 880, e: 910, avg: 64, around: 71, drop: 7.2 }])).toBe('2:40–3:10 PM (7 bpm below the level around it)')
  })
  it('summarises the chart for screen readers (RD-08)', () => {
    const d: HeartRateDay = {
      date: '2026-12-10', minutes: [['10:00', 70, 68, 72], ['10:05', 60, 58, 61]], sleep: [], workouts: [], resting_hr: 55,
      waking_window: { start: '06:00', end: '22:00' }, dips: [{ start: '14:40', end: '15:10', avg: 64, around: 71, drop: 7 }],
      quietest_awake: null, minute_detail: 'present', last_synced: null,
    }
    const m = dayModel(d)
    const bs = bucketize(m.mins, 360, 1320, 5)
    const text = chartSummary(m, 360, 1320, figures(m.mins, bs, 360, 1320), DEFAULT_LAYERS, 5)
    expect(text).toMatch(/6:00 AM–10:00 PM/)
    expect(text).toMatch(/Lowest 60 bpm at 10:05 AM/)
    expect(text).toMatch(/Highest 70 bpm at 10:00 AM/)
    expect(text).toMatch(/Resting 55 bpm/)
    expect(text).toMatch(/Dips while awake: 2:40–3:10 PM/)
  })
})

describe('layers (D-H3)', () => {
  it('default: asleep, naps, workouts and dips on, the quietest stretch off', () => {
    expect(loadLayers()).toEqual({ sleep: true, nap: true, work: true, dip: true, quiet: false })
  })
  it('remembers a choice, and ignores a broken stored value', () => {
    saveLayers({ ...DEFAULT_LAYERS, work: false, quiet: true })
    expect(loadLayers()).toMatchObject({ work: false, quiet: true, sleep: true })
    localStorage.setItem(LAYERS_KEY, '{nope')
    expect(loadLayers()).toEqual(DEFAULT_LAYERS)
  })
})
