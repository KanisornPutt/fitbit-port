import { describe, expect, it } from 'vitest'
import { bandOf, bedtimeNote, dialLabel, dialSegments, formatMeasureValue, measureSource, measuresOf, mostLost, mostLostLine, partWhy, trackPct } from './quality'
import { makeQuality } from './qualityFixtures'

describe('dialSegments', () => {
  it('spreads the five parts over the whole circle in score order', () => {
    const segs = dialSegments(makeQuality())
    expect(segs.map((s) => s.key)).toEqual(['duration', 'continuity', 'restoration', 'depth', 'regularity'])
    expect(segs[0]).toMatchObject({ start: 0, kept: 0.35, span: 0.35 })
    expect(segs[1].start).toBeCloseTo(0.35)
    expect(segs[4].kept).toBeCloseTo(0.01)
    expect(segs.reduce((a, s) => a + s.span, 0)).toBeCloseTo(1)
  })

  it('rescales a missing part out so the rest still fill the circle', () => {
    const q = makeQuality({
      parts: [
        { key: 'duration', points: 35, max: 35 },
        { key: 'continuity', points: 15, max: 25 },
        { key: 'restoration', points: null, max: 20 },
        { key: 'depth', points: 5, max: 10 },
        { key: 'regularity', points: 10, max: 10 },
      ],
    })
    const segs = dialSegments(q)
    expect(segs.map((s) => s.key)).not.toContain('restoration')
    expect(segs.reduce((a, s) => a + s.span, 0)).toBeCloseTo(1)
  })

  it('is empty with no parts', () => {
    expect(dialSegments(makeQuality({ parts: [] }))).toEqual([])
  })
})

describe('formatMeasureValue', () => {
  const by = (k: string) => makeQuality().measures.find((x) => x.key === k)!
  it('formats by unit', () => {
    expect(formatMeasureValue(by('time_asleep'))).toBe('7h 20m')
    expect(formatMeasureValue(by('latency'))).toBe('6 min')
    expect(formatMeasureValue(by('full_awakenings'))).toBe('2')
    expect(formatMeasureValue(by('deep_pct'))).toBe('17%')
    expect(formatMeasureValue(by('sleeping_hr'))).toBe('58 bpm')
    expect(formatMeasureValue(by('hrv'))).toBe('41 ms')
    expect(formatMeasureValue(by('time_to_sound_sleep'))).toBe('25m')
  })
  it('shows the clock time for bedtime, and a dash for a missing value', () => {
    expect(formatMeasureValue(by('bedtime'))).toBe('11:56 PM')
    expect(formatMeasureValue(by('restlessness'))).toBe('—')
  })
  it('adds the lowest-HR time to its source line', () => {
    expect(measureSource(by('lowest_hr'))).toBe('your usual 53 · at 6:31 AM')
    expect(measureSource(by('bedtime'))).toBe('vs your 14-night usual · good ± 30 min')
  })
})

describe('grouping and tracks', () => {
  it('groups measures by part and keeps the unscored ones apart', () => {
    const q = makeQuality()
    expect(measuresOf(q, 'continuity').map((m) => m.key)).toEqual(['latency', 'full_awakenings', 'waso', 'restlessness'])
    expect(measuresOf(q, 'unscored')).toHaveLength(4)
    expect(measuresOf(null, 'depth')).toEqual([])
  })
  it('places a value on its domain, clamped, and has no position without one', () => {
    expect(trackPct(45, [0, 90])).toBe(50)
    expect(trackPct(200, [0, 90])).toBe(100)
    expect(trackPct(-5, [0, 90])).toBe(0)
    expect(trackPct(5, null)).toBeNull()
  })
})

describe('copy', () => {
  it('names the parts that lost the most points, with why', () => {
    const line = mostLostLine(makeQuality())
    expect(line.lead).toBe('Most points lost: ')
    expect(line.parts.map((p) => p.label)).toEqual(['regularity', 'continuity'])
    expect(line.parts[0].why).toBe('bed 2h 40m earlier than your usual')
    expect(line.parts[1].why).toBe('6 min to fall asleep · 2 wake-ups over 5 min · 25 min awake in the night')
  })
  it('says so when nothing cost much', () => {
    const line = mostLostLine(makeQuality({ most_lost: [] }))
    expect(line.parts).toEqual([])
    expect(line.lead).toMatch(/full-marks/)
  })
  it('falls back to computing the lost parts when the API sends no list', () => {
    expect(mostLost(makeQuality({ most_lost: undefined }))).toEqual(['regularity', 'continuity'])
  })
  it('words regularity for later, on-usual and unknown bedtimes', () => {
    expect(partWhy(makeQuality({ bedtime_offset_minutes: 90 }), 'regularity')).toBe('bed 1h 30m later than your usual')
    expect(partWhy(makeQuality({ bedtime_offset_minutes: 0 }), 'regularity')).toBe('right on your usual bedtime')
    expect(partWhy(makeQuality({ bedtime_offset_minutes: null }), 'regularity')).toBe('not enough nights yet')
  })
  it('picks the D11 note by tone', () => {
    expect(bedtimeNote(makeQuality())).toMatchObject({ tone: 'good', title: 'Going to bed earlier is a good change.' })
    expect(bedtimeNote(makeQuality({ bedtime_note: 'before_10pm' }))).toMatchObject({ tone: 'warn', title: 'Earlier than 10 PM.' })
    expect(bedtimeNote(makeQuality({ bedtime_note: null }))).toBeNull()
  })
  it('bands a score and describes the dial', () => {
    expect([90, 85, 84, 70, 69, 60, 59].map(bandOf)).toEqual(['Great', 'Great', 'Good', 'Good', 'Fair', 'Fair', 'Low'])
    expect(bandOf(null)).toBeNull()
    expect(dialLabel(makeQuality())).toMatch(/^Sleep score 80 of 100, Good: duration 35 of 35, continuity 19 of 25/)
  })
})
