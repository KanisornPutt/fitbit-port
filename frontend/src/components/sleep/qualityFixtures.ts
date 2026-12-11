/* Test-only: a `quality` object shaped as the 0.11 API contract defines it
   (synthetic numbers, never read from a database). Not imported by app code. */

import type { SleepMeasure, SleepQuality } from '../../lib/api'

const m = (x: Partial<SleepMeasure> & Pick<SleepMeasure, 'key' | 'label' | 'value'>): SleepMeasure => ({
  part: null,
  unit: null,
  source: 'standard',
  note: null,
  good: null,
  bad: null,
  usual: null,
  domain: null,
  verdict: null,
  extra: null,
  ...x,
})

export function makeQuality(over: Partial<SleepQuality> = {}): SleepQuality {
  return {
    score: 80,
    band: 'Good',
    age_group: 'adult',
    age_group_source: 'default',
    parts: [
      { key: 'duration', points: 35, max: 35 },
      { key: 'continuity', points: 19, max: 25 },
      { key: 'restoration', points: 17, max: 20 },
      { key: 'depth', points: 8, max: 10 },
      { key: 'regularity', points: 1, max: 10 },
    ],
    most_lost: ['regularity', 'continuity'],
    bedtime_offset_minutes: -160,
    bedtime_note: 'good_change',
    measures: [
      m({ key: 'time_asleep', part: 'duration', label: 'Time asleep', value: 440, unit: 'min', note: 'your goal 7h · NSF 7–9h', good: [420, 540], bad: [0, 240], domain: [0, 600], verdict: 'Good' }),
      m({ key: 'latency', part: 'continuity', label: 'Time to fall asleep', value: 6, unit: 'min', note: 'good ≤ 30 min', good: [0, 30], bad: [60, 90], domain: [0, 90], verdict: 'Good' }),
      m({ key: 'full_awakenings', part: 'continuity', label: 'Wake-ups over 5 min', value: 2, unit: null, note: 'good 0–1', good: [0, 1], bad: [4, 6], domain: [0, 6], verdict: 'Fair' }),
      m({ key: 'waso', part: 'continuity', label: 'Awake after falling asleep', value: 25, unit: 'min', note: 'good ≤ 20 min', good: [0, 20], bad: [41, 90], domain: [0, 90], verdict: 'Fair' }),
      m({ key: 'restlessness', part: 'continuity', label: 'Restlessness', value: null, unit: null, source: 'usual', note: 'short stirs · vs your usual' }),
      m({ key: 'sleeping_hr', part: 'restoration', label: 'Sleeping heart rate', value: 58, unit: 'bpm', source: 'usual', note: 'vs your usual · lower is better', usual: 57, domain: [40, 75], verdict: 'Good' }),
      m({ key: 'hrv', part: 'restoration', label: 'HRV', value: 41, unit: 'ms', source: 'usual', note: 'vs your usual · higher is better', usual: 45, domain: [0, 180], verdict: 'Fair' }),
      m({ key: 'deep_pct', part: 'depth', label: 'Deep', value: 17, unit: '%', note: 'good 16–20% (adults)', good: [16, 20], bad: [0, 5], domain: [0, 40], verdict: 'Good' }),
      m({ key: 'rem_pct', part: 'depth', label: 'REM', value: 19, unit: '%', note: 'good 21–30%', good: [21, 30], bad: [41, 60], domain: [0, 50], verdict: 'Fair' }),
      m({ key: 'bedtime', part: 'regularity', label: 'Bedtime', value: -160, unit: 'min', source: 'usual', note: 'vs your 14-night usual · good ± 30 min', good: [-30, 30], domain: [-180, 180], usual: 0, verdict: 'Low', extra: '11:56 PM' }),
      m({ key: 'time_to_sound_sleep', part: 'unscored', label: 'Time to sound sleep', value: 25, unit: 'min', source: 'usual', note: 'your usual 20m', usual: 20, domain: [0, 120], verdict: 'Good' }),
      m({ key: 'sound_pct', part: 'unscored', label: 'Sound sleep', value: 71, unit: '%', source: 'usual', note: 'share of time asleep · your usual 68%', usual: 68, domain: [0, 100], verdict: 'Good' }),
      m({ key: 'lowest_hr', part: 'unscored', label: 'Lowest heart rate', value: 52, unit: 'bpm', source: 'usual', note: 'your usual 53', extra: 'at 6:31 AM', usual: 53, domain: [40, 75], verdict: 'Good' }),
      m({ key: 'efficiency', part: 'unscored', label: 'Efficiency', value: 91, unit: '%', note: 'asleep ÷ in bed · good ≥ 85%', good: [85, 100], bad: [50, 74], domain: [50, 100], verdict: 'Good' }),
    ],
    ...over,
  }
}
