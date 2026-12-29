export type MetricSummary = {
  metric: string
  points: { date: string; value: number; in_bed_minutes?: number | null }[]
  latest: number | null
  avg_7d: number | null
  avg_28d: number | null
}

/** One merged run of a sleep stage (consecutive same-stage segments joined). */
export type SleepSegment = {
  /** ISO datetime with offset. */
  start: string
  end: string
  stage: 'LIGHT' | 'DEEP' | 'REM' | 'AWAKE' | (string & {})
}

export type SleepSummary = {
  id: string
  start_time: string
  end_time: string
  type: string | null
  /** Local wake date the night is attributed to (FR-023). */
  night_date: string
  /** Session span (bedtime -> wake), AWAKE intervals included. */
  duration_minutes: number
  /** Time actually asleep (non-AWAKE stages); null when no stages. */
  asleep_minutes: number | null
  stage_minutes: Record<string, number>
  /** Time-ordered stage timeline; empty when the night has no stage data. */
  segments: SleepSegment[]
  time_to_bed: string | null
  time_in_bed_minutes: number | null
  /** @deprecated alias of full_awakenings for one release; read full_awakenings first. */
  interruptions?: { count: number; duration_minutes: number }
  /** Awake stretches of 5 min or more inside the night (release 0.11). */
  full_awakenings?: { count: number; duration_minutes: number }
  /** Our sleep score and the figures behind it; null for naps, CLASSIC nights and nights under 3 h. */
  quality?: SleepQuality | null
  /** RH-05: overnight HRV for the main sleep; null for naps and nights before RH-05. */
  hrv?: NightHrv | null
  /** RN-01 (naps): per-minute heart rate ([local minute, bpm]) for naps; null for main sleeps. */
  heart_rate?: [string, number][] | null
}

/** RH-05: a night's 5-minute HRV readings ([time, ms]), coverage, own HRV and the normal range then. */
export type NightHrv = {
  coverage: number | null
  low_quality: boolean
  samples: [string, number][]
  nightly_ms: number | null
  range: { low: number; high: number } | null
}

export type SleepPartKey = 'duration' | 'continuity' | 'restoration' | 'depth' | 'regularity'
export type SleepBand = 'Great' | 'Good' | 'Fair' | 'Low'
export type SleepVerdict = 'Good' | 'Fair' | 'Low'

export type SleepPart = {
  key: SleepPartKey
  /** null = no data for this part; it is left out and the rest rescaled. */
  points: number | null
  max: number
}

export type SleepMeasure = {
  key: string
  /** The scored part this belongs to; "unscored" (or missing) for the "Also from this night" group. */
  part?: SleepPartKey | 'unscored' | null
  label: string
  value: number | null
  unit?: string | null
  source?: 'standard' | 'usual' | null
  note?: string | null
  good?: [number, number] | null
  bad?: [number, number] | null
  usual?: number | null
  domain?: [number, number] | null
  verdict?: SleepVerdict | null
  extra?: string | null
}

export type SleepQuality = {
  score: number | null
  band: SleepBand | null
  age_group?: string | null
  age_group_source?: 'birth_date' | 'default' | null
  parts: SleepPart[]
  /** Parts that lost 2 points or more, most first, at most 2. */
  most_lost?: SleepPartKey[]
  bedtime_offset_minutes?: number | null
  bedtime_note?: 'good_change' | 'before_10pm' | null
  measures: SleepMeasure[]
}

export type SleepQuality7d = {
  avg_score: number | null
  nights_scored: number
  best: { night_date: string; score: number } | null
  /** Percent of each part's points kept over the window (0-100). */
  part_pct: Partial<Record<SleepPartKey, number | null>>
  weakest_part: SleepPartKey | null
}

export type HealthProfile = {
  birth_date: string | null
  age: number | null
  age_group: string
  age_group_source: 'birth_date' | 'default'
  height: { value: number; date: string } | null
  weight: { value: number; date: string } | null
  /** Your own maximum heart rate (120–230), or null = estimated. */
  max_hr?: number | null
  /** The estimate from your age (208 − 0.7 × age), or null without a birth date. Read-only. */
  max_hr_estimate?: number | null
  /** For heart load (D-C3): the sex that picks the curve's shape, or null = not set (the middle curve). */
  sex?: ProfileSex | null
}

export type ProfileSex = 'female' | 'male'

export async function fetchProfile(): Promise<HealthProfile> {
  const res = await fetch('/api/profile')
  if (!res.ok) throw new Error('failed to load profile')
  return res.json()
}

/** PUT the profile. The birth date is always sent. `maxHr` and `sex` are sent only when given
    (undefined leaves them alone; null clears them). */
export async function saveProfile(birthDate: string | null, maxHr?: number | null, sex?: ProfileSex | null): Promise<HealthProfile> {
  const res = await fetch('/api/profile', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ birth_date: birthDate, ...(maxHr !== undefined && { max_hr: maxHr }), ...(sex !== undefined && { sex }) }),
  })
  if (!res.ok) {
    let detail = ''
    try {
      const body = await res.json()
      detail = typeof body.detail === 'string' ? body.detail : ''
    } catch {
      /* no body */
    }
    throw new Error(detail || `Couldn't save (${res.status})`)
  }
  return res.json()
}

/** Where "usual" sits on the 0–100 recovery scale and the word bands, from
    the backend (metrics/config.yaml recovery_score), never hard-coded here. */
export type RecoveryScale = {
  /** The score of a normal day (about 70). */
  centre: number
  /** Overall score below this reads "Rest day". */
  rest_below: number
  /** Overall score below this (and at or above rest_below) reads "Go easy today"; from here to ready_from it reads "Normal day". */
  easy_below: number
  /** Overall score at or above this reads "Ready to push". */
  ready_from: number
  /** A component score below this is worse than usual. */
  component_worse_below: number
  /** A component score at or above this is better than usual. */
  component_better_from: number
}

export type RecoveryScore = {
  scale: RecoveryScale
  score: number | null
  subscores: { hrv: number | null; resting_heart_rate: number | null; sleep: number | null }
  valid: boolean
  /** The two parts of the HRV score: last night, the 7-day trend, and the weight on last night (0–1). */
  hrv_parts?: { last_night: number | null; trend: number | null; blend: number }
  status: 'ok' | 'insufficient_data'
}

export type SummarySleep = {
  id: string
  start_time: string
  end_time: string
  night_date: string
  type: string | null
  duration_minutes: number
  /** Time actually asleep (non-AWAKE stages); null when no stages. */
  asleep_minutes: number | null
  time_to_bed: string | null
  time_in_bed_minutes: number | null
  stage_minutes: Record<string, number>
  /** Time-ordered stage timeline; empty when the night has no stage data. */
  segments: SleepSegment[]
  /** Our sleep score for this night (release 0.11); null when it can't be scored. */
  quality?: SleepQuality | null
}

/** RH-05: a night's overnight HRV coverage; a low-quality reading is left out of the score. */
export type HrvQuality = { night: string; coverage: number | null; low_quality: boolean }

export type SummaryResponse = {
  date: string
  /** Most recent session, only if it ended recently enough to be "last night". */
  last_night_sleep: SummarySleep | null
  /** Most recent completed session within the past week, whatever its date. */
  latest_sleep: SummarySleep | null
  vitals: Record<string, MetricSummary>
  today_activity: { steps: number | null; active_energy_kcal: number | null }
  recovery: RecoveryScore
  anomaly_flags: Record<string, AnomalyFlag>
  hrv_quality?: HrvQuality | null
  /** 0.12.2 REW-02: several vitals drifting the worse way together; optional for an older API. */
  early_warning?: EarlyWarning | null
  /** Irregular-rhythm alerts not marked "Got it" yet, newest first. */
  rhythm_alerts?: RhythmAlert[]
}

/** One of Google's irregular-rhythm (AFib) alerts; local ISO times. */
export type RhythmAlert = { id: string; start: string; end: string; seen: boolean }

/** RR-04: marks only the alerts that were on screen; answers with the ones still unread. */
export async function markRhythmAlertsSeen(ids: string[]): Promise<{ unseen: RhythmAlert[] }> {
  const res = await fetch('/api/rhythm-alerts/seen', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  })
  if (!res.ok) throw new Error('failed to mark the alerts as read')
  return res.json()
}

/** 0.12.2 Part A: one signal when 2+ vitals sit on their worse side of usual for 2+ nights. */
export type EarlyWarning = {
  level: 'watch' | 'strong'
  nights: number
  since: string
  measures: { metric: string; z: number; direction: 'above' | 'below' }[]
}

export async function fetchSummary(): Promise<SummaryResponse> {
  const res = await fetch('/api/summary')
  if (!res.ok) throw new Error('failed to load summary')
  return res.json()
}

export type SleepResponse = {
  sessions: SleepSummary[]
  avg_asleep_minutes_7d: number | null
  avg_asleep_minutes_28d: number | null
  sleep_debt_minutes_7d: number | null
  bedtime_consistency_stddev_minutes_7d: number | null
  wake_time_consistency_stddev_minutes_7d: number | null
  goal_minutes_per_night: number
  /** Nights with a main sleep inside window_7d / window_28d (missing nights
      are skipped, not counted as 0). Optional: older backends omit them. */
  nights_counted_7d?: number
  nights_counted_28d?: number
  window_7d?: SleepWindow
  window_28d?: SleepWindow
  /** Score summary over the same 7-night window (release 0.11). */
  quality_7d?: SleepQuality7d | null
}

/** The nights an aggregate covers. It ends yesterday until today's night syncs. */
export type SleepWindow = { start: string; end: string; nights: number }

export async function fetchSleep(days = 28): Promise<SleepResponse> {
  const res = await fetch(`/api/sleep?days=${days}`)
  if (!res.ok) throw new Error('failed to load sleep')
  return res.json()
}

export type AnomalyFlag = {
  flagged: boolean
  consecutive_count: number
  latest_z: number | null
  status: 'ok' | 'insufficient_baseline'
  baseline: { mean: number | null; stddev: number | null; n: number; valid: boolean }
  /** Which direction counts as "worse" for this vital (metrics/config.yaml). */
  direction: 'above' | 'below'
  /** The z threshold the usual range and the flag use (metrics/config.yaml). */
  z_threshold: number
  /** Baseline mean ± z_threshold × SD; null while the baseline is building. */
  usual_range: { low: number; high: number } | null
}

export type HrvVerdict = 'bouncing_back' | 'still_low' | 'dipping' | 'normal' | 'above_usual'

export type HrvTrend = {
  nights_in_7: number
  avg_7d_ms: number | null
  range_low_ms: number | null
  range_high_ms: number | null
  position: 'inside' | 'above' | 'below' | null
  days_below: number
  /** The latest 3 readings from the last 5 days; null with fewer. */
  recent: { avg_ms: number; position: 'inside' | 'above' | 'below' | null; dates: string[] } | null
  /** Recent nights and 7-day average read together; null when either is missing. */
  verdict: HrvVerdict | null
  /** 7-day average per day. */
  line: { date: string; value: number }[]
  /** Normal range per day. */
  range_line: { date: string; low: number; high: number }[]
  steadiness: {
    status: 'steady' | 'less_steady' | 'not_enough_nights' | 'not_enough_history'
    cv_pct: number | null
    usual_cv_pct_p80: number | null
  }
}

export type VitalsResponse = {
  days: number
  metrics: Record<string, MetricSummary>
  anomaly_flags: Record<string, AnomalyFlag>
  hrv_trend?: HrvTrend
  hrv_quality?: HrvQuality | null
  early_warning?: EarlyWarning | null
  /** Nights in the range when the signal was on. */
  early_warning_days?: Record<string, EarlyWarning>
  /** Every irregular-rhythm alert, newest first; status is null while it isn't known whether they are on. */
  rhythm?: { alerts: RhythmAlert[]; status: { on: boolean; checked_until: string | null } | null }
}

export async function fetchVitals(days = 28): Promise<VitalsResponse> {
  const res = await fetch(`/api/vitals?days=${days}`)
  if (!res.ok) throw new Error('failed to load vitals')
  return res.json()
}

/** 0.13 (daytime heart rate): one local day of minute-by-minute heart rate with its context.
    Times are local "HH:MM" ("24:00" = end of the day). */
export type HeartRateZones = {
  /** [lowest, highest] bpm for zones 1..5. */
  bounds: [number, number][]
  resting: number
  resting_date: string
  max: number
  max_source: 'setting' | 'age' | 'reached' | 'fitbit'
}

export type HeartRateWorkout = {
  id?: string
  start: string
  end: string
  name: string
  /** The exercise type (e.g. RUNNING). */
  type?: string | null
  /** From the minutes inside the workout; null when there are none. */
  hr?: {
    avg: number
    max: number
    /** Minutes in zones 1..5; null when there are no zones. */
    zone_minutes: number[] | null
    /** Null with no zones. */
    below_minutes: number | null
    /** Share of the workout's minutes that have a reading (0–1). */
    coverage: number
    /** Heart load of the workout (its minutes that count); null when there is none. */
    load?: number | null
  } | null
  extras?: {
    distance_km: number | null
    pace_sec_per_km: number | null
    calories: number | null
    google_avg_hr: number | null
    google_zone_minutes: { light: number | null; moderate: number | null; vigorous: number | null; peak: number | null } | null
  } | null
}

export type HeartRateDay = {
  date: string
  /** [time, average, lowest, highest] per minute that has a reading. */
  minutes: [string, number, number, number][]
  sleep: { start: string; end: string; kind: 'sleep' | 'nap' }[]
  workouts: HeartRateWorkout[]
  /** Zones 1–5 for this day, or null when there is no resting rate to build them from. */
  zones?: HeartRateZones | null
  resting_hr: number | null
  waking_window: { start: string; end: string }
  dips: { start: string; end: string; avg: number; around: number; drop: number }[]
  quietest_awake: { start: string; end: string; avg: number } | null
  minute_detail: 'present' | 'freed' | 'none'
  last_synced: string | null
}

export async function fetchHeartRateDay(date: string): Promise<HeartRateDay> {
  const res = await fetch(`/api/heart-rate/day?date=${encodeURIComponent(date)}`)
  if (!res.ok) throw new Error('failed to load heart rate')
  return res.json()
}

export async function fetchTrend(metric: string, days = 28): Promise<MetricSummary> {
  const res = await fetch(`/api/trends?metric=${metric}&days=${days}`)
  if (!res.ok) throw new Error(`failed to load trend for ${metric}`)
  return res.json()
}

export type Workout = {
  id: string
  start_time: string
  end_time: string
  exercise_type: string | null
  display_name: string | null
  metrics_summary: Record<string, unknown> | null
}

export async function fetchWorkoutTrend(days = 28): Promise<{ days: number; workouts: Workout[] }> {
  const res = await fetch(`/api/trends/workouts?days=${days}`)
  if (!res.ok) throw new Error('failed to load workouts')
  return res.json()
}

export type HabitId = 'caffeine' | 'alcohol' | 'late_meal' | 'stress' | 'gym'

/** One journal day as the API returns it (GET /api/journal). */
export type JournalEntry = {
  date: string
  caffeine: boolean
  alcohol: boolean
  late_meal: boolean
  stress: boolean
  gym: boolean
  note: string
  felt_rating: number
  mood_tags?: string[]
  factors?: string[]
  /** UTC ISO 8601; null for entries saved before timestamps existed. */
  logged_at?: string | null
  updated_at?: string | null
}

/** The POST body: both arrays are always sent explicitly. */
export type JournalPayload = Omit<JournalEntry, 'mood_tags' | 'factors' | 'logged_at' | 'updated_at'> & {
  mood_tags: string[]
  factors: string[]
}

/** GET /api/journal/options: the vocabulary, owned by the server. */
export type JournalOptions = {
  moods: { value: number; label: string }[]
  mood_tags: { pleasant: string[]; unpleasant: string[] }
  factors: { id: string; label: string }[]
  habits: { id: string; label: string }[]
}

export async function fetchJournalOptions(): Promise<JournalOptions> {
  const res = await fetch('/api/journal/options')
  if (!res.ok) throw new Error('failed to load journal options')
  const data = await res.json()
  if (!Array.isArray(data?.moods) || !data?.mood_tags || !Array.isArray(data?.factors) || !Array.isArray(data?.habits)) {
    throw new Error('unexpected journal options')
  }
  return data
}

export async function fetchJournal(days = 30): Promise<{ entries: JournalEntry[] }> {
  const res = await fetch(`/api/journal?days=${days}`)
  if (!res.ok) throw new Error('failed to load journal')
  return res.json()
}

export async function fetchJournalRange(start: string, end: string): Promise<{ entries: JournalEntry[] }> {
  const res = await fetch(`/api/journal?start=${start}&end=${end}`)
  if (!res.ok) throw new Error('failed to load journal range')
  return res.json()
}

export async function postJournal(entry: JournalPayload): Promise<JournalEntry> {
  const res = await fetch('/api/journal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(entry),
  })
  if (!res.ok) throw new Error('failed to save journal entry')
  return res.json()
}

/* Heart load (0.13): GET /api/heart-load?weeks=N, and Insights' training_load. */
export type HeartLoadStatus = 'under' | 'maintaining' | 'building' | 'too_much'
export type HeartLoadFindingKind = 'spike_recovery_dropping' | 'high_recovering_well' | 'below_usual_3_weeks'

export type HeartLoadFinding = {
  kind: HeartLoadFindingKind
  pct: number
  /** Recovery scores of the week's last 3 days that have one. */
  recovery: number[]
  /** This week's % and the 2 before it, oldest first. */
  weeks_pct: number[]
}

export type HeartLoadWeek = {
  start: string
  end: string
  partial: boolean
  days: { date: string; load: number | null }[]
  total: number
  days_with_data: number
  target: number | null
  pct: number | null
  status: HeartLoadStatus | null
  to_go: number | null
  days_left: number
  recovery_avg: number | null
  recovery_low_days: number
  recovery_days: number
  finding: HeartLoadFinding | null
}

/** Oldest week first, the current week last. */
export type TrainingLoad = { weeks: HeartLoadWeek[] }

export type HeartLoadResponse = {
  today: string
  /** The recovery score's centre: below it counts as below your normal. */
  recovery_normal: number
  weeks: HeartLoadWeek[]
}

export async function fetchHeartLoad(weeks = 8): Promise<HeartLoadResponse> {
  const res = await fetch(`/api/heart-load?weeks=${weeks}`)
  if (!res.ok) throw new Error('failed to load heart load')
  return res.json()
}

export type SedentaryResult = {
  current_streak_days: number
  flagged: boolean
  threshold_minutes: number
}

export type JournalCorrelation = {
  factor: string
  metric: string
  r: number | null
  n: number
  sufficient: boolean
  source: 'journal' | 'auto'
  n_yes: number
  n_no: number
  mean_yes: number | null
  mean_no: number | null
  diff: number | null
  /** RH-06: beats chance (|r| >= z/sqrt(n)) and the difference is big enough to show. */
  clear?: boolean
}

/** Thresholds the Insights page explains itself with (metrics/config.yaml). */
export type InsightsThresholds = {
  correlation_min_entries: number
  correlation_min_per_group: number
  /** RH-06: z of the chance test a finding must pass to show (1.96 ≈ p < 0.05). */
  correlation_significance_z?: number
  sedentary_min_streak_days: number
  training_lookback_days?: number
}

export type InsightsResponse = {
  thresholds: InsightsThresholds
  recovery: RecoveryScore
  anomaly_flags: Record<string, AnomalyFlag>
  training_load: TrainingLoad
  sedentary: SedentaryResult
  journal_correlations: JournalCorrelation[]
  /** RN-04 (naps): nap days vs days without; optional for an older API. */
  naps?: NapPatterns
}

export type NapPatterns = { nap_days: number; days: number; rows: JournalCorrelation[] }

export async function fetchInsights(): Promise<InsightsResponse> {
  const res = await fetch('/api/insights')
  if (!res.ok) throw new Error('failed to load insights')
  return res.json()
}

export type SyncStatus = {
  syncing: boolean
  last_started_at: string | null
  last_finished_at: string | null
  last_result: { data_type: string; status: string; count?: number; error?: string }[] | null
  last_error: string | null
}

export async function fetchSyncStatus(): Promise<SyncStatus> {
  const res = await fetch('/sync/status')
  if (!res.ok) throw new Error('failed to load sync status')
  return res.json()
}

export async function triggerSync(): Promise<{ status: string; results: unknown }> {
  const res = await fetch('/sync/now', { method: 'POST' })
  if (!res.ok) throw new Error('failed to trigger sync')
  return res.json()
}

export type GoalKind = 'every_day' | 'days_a_week' | 'weekly_total' | 'nights_a_week'

export type Goal = {
  id: number
  metric: string
  target: number
  created_at: string
  current: number | null
  current_date: string | null
  direction: 'higher' | 'lower'
  progress: number | null
  met: boolean | null
  /** Today's still-accumulating value (steps etc.), not a final verdict. */
  in_progress: boolean
  /** Judged on N days (nights) a week; null = every day (or the weekly total). */
  days_per_week?: number | null
  /** What kind of goal this is (Part B). Older responses lack it: see goalKind(). */
  kind?: GoalKind
  /** Heart load goals: true = the target follows your weekly heart-load target; `target` is then this week's. */
  follow_target?: boolean
}

export async function fetchGoals(): Promise<{ goals: Goal[] }> {
  const res = await fetch('/api/goals')
  if (!res.ok) throw new Error('failed to load goals')
  return res.json()
}

export async function createGoal(
  goal: { metric: string; target: number; days_per_week?: number } | { metric: string; follow_target: true },
): Promise<Goal> {
  const res = await fetch('/api/goals', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(goal),
  })
  if (!res.ok) throw new Error('failed to create goal')
  return res.json()
}

export type CoachNote = {
  id: number
  created_at: string
  note: string
  /** desktop | chat | digest; null for notes saved before the column existed. */
  source: string | null
  /** The local day the note is about, YYYY-MM-DD. */
  for_date: string
  /** observation (`note`), suggestion (`try`) or a longer-term pattern (`insight`, R4-22). */
  kind: 'note' | 'try' | 'insight'
  /** Tries only: open | done | skipped; null for observations. */
  status: 'open' | 'done' | 'skipped' | null
  status_at: string | null
  /** An open try left unanswered for more than 7 days: shown as "No answer". */
  expired: boolean
}

export type CoachTryStatus = 'open' | 'done' | 'skipped'

export async function updateCoachNote(id: number, status: CoachTryStatus): Promise<CoachNote> {
  const res = await fetch(`/api/coach/notes/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  })
  if (!res.ok) throw new Error('failed to update coach note')
  return res.json()
}

export async function fetchCoachNotes(limit = 30): Promise<{ notes: CoachNote[] }> {
  const res = await fetch(`/api/coach/notes?limit=${limit}`)
  if (!res.ok) throw new Error('failed to load coach notes')
  const data = await res.json()
  if (!Array.isArray(data?.notes)) throw new Error('unexpected coach notes')
  return data
}

export async function deleteCoachNote(id: number): Promise<void> {
  const res = await fetch(`/api/coach/notes/${id}`, { method: 'DELETE' })
  if (!res.ok) throw new Error('failed to delete coach note')
}

export type CoachSettings = {
  digest_enabled: boolean
  /** False when the server runs with COACH_ENABLED=false (e.g. demo mode). */
  coach_enabled: boolean
  /** Which model writes the morning digest (R4-21). */
  digest_model: 'sonnet' | 'opus'
  /** The short coach note at the top of each page (R4-23). */
  page_notes_enabled: boolean
  digest: {
    last_run_at: string | null
    last_status: 'ok' | 'failed' | null
    today_note_id: number | null
  }
}

export async function fetchCoachSettings(): Promise<CoachSettings> {
  const res = await fetch('/api/coach/settings')
  if (!res.ok) throw new Error(`Coach settings failed (${res.status})`)
  return res.json()
}

export async function updateCoachSettings(body: Partial<Pick<CoachSettings, 'digest_enabled' | 'digest_model' | 'page_notes_enabled'>>): Promise<CoachSettings> {
  const res = await fetch('/api/coach/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`Saving the coach setting failed (${res.status})`)
  return res.json()
}

/** 0.12.2 Part B: the automatic weekly review (GET /api/coach/weekly). */
export type WeeklyReview = { id: number; start: string; end: string; text: string; created_at: string }

export type WeeklyState = {
  latest: WeeklyReview | null
  previous: WeeklyReview[]
  enabled: boolean
  /** 0 = Sunday .. 6 = Saturday */
  day: number
  day_name: string
  next_review_day: string
  is_review_day: boolean
  coach_enabled: boolean
  running: boolean
  /** ISO time the running review started; null when idle (older servers omit it). */
  running_since?: string | null
  /** Middle of the last few run durations in seconds; null with no past runs. */
  usual_seconds?: number | null
  manual_runs_left: number
  last_run_at: string | null
  last_status: 'ok' | 'failed' | null
}

export async function fetchWeekly(): Promise<WeeklyState> {
  const res = await fetch('/api/coach/weekly')
  if (!res.ok) throw new Error(`Weekly review failed (${res.status})`)
  return res.json()
}

export async function updateWeeklySettings(body: { enabled?: boolean; day?: number }): Promise<WeeklyState> {
  const res = await fetch('/api/coach/weekly/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`Saving the weekly review setting failed (${res.status})`)
  return res.json()
}

export async function runWeeklyNow(): Promise<WeeklyState> {
  const res = await fetch('/api/coach/weekly/run', { method: 'POST' })
  if (!res.ok) {
    let detail = `Run now failed (${res.status})`
    try {
      detail = (await res.json()).detail ?? detail
    } catch {
      /* keep the status message */
    }
    throw new Error(detail)
  }
  return res.json()
}

/** R4-23: the coach's short note for one page. `off` = page notes are off (the switch, or
    the coach is disabled on the server): show nothing. */
export type PageKey = 'journal' | 'sleep' | 'vitals' | 'activity' | 'insights' | 'goals'

export type PageNote =
  | { status: 'none'; writing?: boolean }
  | { status: 'off'; writing?: boolean }
  | { status: 'ok'; page: PageKey; coach_day: string; text: string; created_at: string; model: string; forces_left: number; writing?: boolean }

export async function fetchPageNote(page: PageKey): Promise<PageNote> {
  const res = await fetch(`/api/page-notes/${page}`)
  if (!res.ok) throw new Error(`Page note failed (${res.status})`)
  return res.json()
}

/** Thrown for the "New note" cap (HTTP 429); `message` is a friendly sentence. */
export class PageNoteCapError extends Error {}

export async function requestPageNote(
  page: PageKey,
  body: { headline: string; lede: string; numbers?: Record<string, string | number>; force?: boolean },
): Promise<PageNote> {
  const res = await fetch(`/api/page-notes/${page}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (res.status === 429) {
    const data = await res.json().catch(() => null)
    throw new PageNoteCapError(typeof data?.detail === 'string' ? data.detail : "That's enough new notes for today.")
  }
  if (!res.ok) throw new Error(`Page note failed (${res.status})`)
  return res.json()
}
