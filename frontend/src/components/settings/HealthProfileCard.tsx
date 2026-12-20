/* Health profile (release 0.11, R11-05): your birth date, which picks the age
   group for the sleep standards (National Sleep Foundation: 18-25, 26-64, 65+),
   plus Fitbit's latest height and weight, read-only. Sex is optional and only shapes the heart-load curve
   (0.13, D-C3); the sleep standards don't depend on it. Self-contained: its own fetch and save. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useState } from 'react'
import { type HealthProfile, type ProfileSex, fetchProfile, saveProfile } from '../../lib/api'
import { formatDay, localDateKey } from '../../lib/dates'
import { Button, Card, StatusPill } from '../ui'
import { CARD_CONTAINER, ZoneRow } from './Zones'

export const MAX_HR_MIN = 120
export const MAX_HR_MAX = 230

/** The max-heart-rate field's text as a number: null when blank, NaN when it isn't a whole number in range. */
export function parseMaxHr(text: string): number | null {
  const t = text.trim()
  if (t === '') return null
  const n = Number(t)
  return Number.isInteger(n) && n >= MAX_HR_MIN && n <= MAX_HR_MAX ? n : Number.NaN
}

export const DEFAULT_AGE_LINE = 'Not set · using adult (26–64) standards'

/** Whole years between a YYYY-MM-DD birth date and a YYYY-MM-DD "today". */
export function ageOn(birth: string, today: string): number | null {
  const b = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birth)
  const t = /^(\d{4})-(\d{2})-(\d{2})$/.exec(today)
  if (!b || !t) return null
  let age = +t[1] - +b[1]
  if (+t[2] < +b[2] || (+t[2] === +b[2] && +t[3] < +b[3])) age--
  return age
}

/** The age line under the date field, as the mockup words it. */
export function ageGroupLine(birth: string, today: string): string {
  if (!birth) return DEFAULT_AGE_LINE
  const age = ageOn(birth, today)
  if (age == null) return DEFAULT_AGE_LINE
  if (birth > today) return 'That date is in the future.'
  if (age > 120) return "That date doesn't look right."
  if (age < 18) return `Age ${age} · under 18, not covered: using adult (26–64) standards`
  const group = age <= 25 ? 'Young adult (18–25)' : age <= 64 ? 'Adult (26–64)' : 'Older adult (65+)'
  return `Age ${age} · ${group} standards`
}

function Fact({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="min-w-[150px] rounded-card-sm bg-surface-2 px-3 py-2.5">
      <span className="block text-sm text-fg-muted">{label}</span>
      <span className="font-heading text-[1.375rem] leading-tight font-bold tabular-nums">{value}</span>
      <span className="block text-sm text-fg-muted">{sub}</span>
    </div>
  )
}

export function HealthProfileCard() {
  const queryClient = useQueryClient()
  const inputId = useId()
  const maxId = useId()
  const sexId = useId()
  const today = localDateKey()
  const { data, isError, isLoading } = useQuery({ queryKey: ['profile'], queryFn: fetchProfile })
  const [birth, setBirth] = useState('')
  const [maxHr, setMaxHr] = useState('')
  const [sex, setSex] = useState<ProfileSex | ''>('')
  const [loaded, setLoaded] = useState(false)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    if (data && !loaded) {
      setBirth(data.birth_date ?? '')
      setMaxHr(data.max_hr != null ? String(data.max_hr) : '')
      setSex(data.sex ?? '')
      setLoaded(true)
    }
  }, [data, loaded])

  const save = useMutation({
    // The birth date goes with every save; max heart rate and sex only when they changed.
    mutationFn: (v: { birth: string | null; maxHr?: number | null; sex?: ProfileSex | null }) => saveProfile(v.birth, v.maxHr, v.sex),
    onSuccess: (profile: HealthProfile) => {
      queryClient.setQueryData(['profile'], profile)
      setBirth(profile.birth_date ?? '')
      setMaxHr(profile.max_hr != null ? String(profile.max_hr) : '')
      setSex(profile.sex ?? '')
      setSaved(true)
      // The zones on the heart-rate chart follow the max; heart load follows the max and the sex.
      void queryClient.invalidateQueries({ queryKey: ['heart-rate-day'] })
      void queryClient.invalidateQueries({ queryKey: ['heart-load'] })
      void queryClient.invalidateQueries({ queryKey: ['insights'] })
      // The score's age group may have changed.
      void queryClient.invalidateQueries({ queryKey: ['sleep'] })
      void queryClient.invalidateQueries({ queryKey: ['summary'] })
    },
  })

  const maxValue = parseMaxHr(maxHr)
  const maxInvalid = Number.isNaN(maxValue)
  const unchanged = (data?.birth_date ?? '') === birth && (data?.max_hr ?? null) === (maxInvalid ? undefined : maxValue) && (data?.sex ?? '') === sex
  const estimate = data?.max_hr_estimate ?? null
  const invalid = birth !== '' && (birth > today || (ageOn(birth, today) ?? 0) > 120)
  const h = data?.height ?? null
  const w = data?.weight ?? null

  return (
    <Card as="section" id="sec-health" aria-labelledby="settings-health" className={CARD_CONTAINER}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="settings-health" className="font-heading text-[1.375rem] leading-tight font-bold">
          Health profile
        </h2>
        {saved && unchanged && <StatusPill status="good">Saved</StatusPill>}
      </div>
      <ZoneRow
        first
        left={
          <>
            <p className="m-0 max-w-[52ch] text-[0.9375rem]">
              Your birth date picks the age group for the sleep standards (National Sleep Foundation: 18–25, 26–64, 65+). It stays on this computer.
            </p>
            <p className="m-0 max-w-[52ch] text-[0.9375rem] text-fg-muted">
              Height and weight come from Fitbit. They're shown for reference and don't change your sleep score.
            </p>
          </>
        }
        right={
          <>
            {isError && <p className="m-0 font-semibold text-warn-text">Couldn't load your profile. Check that the backend is running.</p>}
            <div className="grid gap-1.5">
              <label htmlFor={inputId} className="text-sm font-semibold">
                Birth date
              </label>
              <input
                id={inputId}
                type="date"
                value={birth}
                max={today}
                disabled={isLoading || isError}
                onChange={(e) => {
                  setBirth(e.target.value)
                  setSaved(false)
                  save.reset()
                }}
                className="min-h-[46px] w-full max-w-[240px] rounded-xl border border-border bg-surface-2 px-3.5 py-2 font-body text-[0.9375rem] text-fg outline-none focus-visible:ring-2 focus-visible:ring-[var(--main-text)]"
              />
              <div className="text-sm" data-testid="age-line">
                {ageGroupLine(birth, today)}
              </div>
            </div>
            <div className="flex flex-wrap gap-3">
              <Fact label="Height · from Fitbit" value={h ? `${h.value} cm` : '—'} sub={h ? `updated ${formatDay(h.date)}` : 'not in Fitbit'} />
              <Fact label="Weight · from Fitbit" value={w ? `${w.value} kg` : '—'} sub={w ? `updated ${formatDay(w.date)}` : 'not in Fitbit'} />
            </div>
            <div className="grid gap-1.5">
              <label htmlFor={maxId} className="text-sm font-semibold">
                Max heart rate (bpm)
              </label>
              <input
                id={maxId}
                type="number"
                inputMode="numeric"
                min={MAX_HR_MIN}
                max={MAX_HR_MAX}
                step={1}
                value={maxHr}
                placeholder={estimate != null ? `Estimated: ${estimate} bpm` : 'Estimated'}
                disabled={isLoading || isError}
                aria-describedby={`${maxId}-hint`}
                aria-invalid={maxInvalid || undefined}
                onChange={(e) => {
                  setMaxHr(e.target.value)
                  setSaved(false)
                  save.reset()
                }}
                className="min-h-[46px] w-full max-w-[240px] rounded-xl border border-border bg-surface-2 px-3.5 py-2 font-body text-[0.9375rem] text-fg outline-none focus-visible:ring-2 focus-visible:ring-[var(--main-text)]"
              />
              <div id={`${maxId}-hint`} className={`text-sm ${maxInvalid ? 'font-semibold text-warn-text' : 'text-fg-muted'}`} data-testid="max-hr-hint">
                {maxInvalid
                  ? `Use a whole number from ${MAX_HR_MIN} to ${MAX_HR_MAX}, or leave it blank.`
                  : `Optional. Blank = estimated${estimate != null ? ` (${estimate} bpm from your age)` : ' from your age'}. Sets the heart-rate zones.`}
              </div>
            </div>
            <div className="grid gap-1.5">
              <label htmlFor={sexId} className="text-sm font-semibold">
                Sex, for heart load
              </label>
              <select
                id={sexId}
                value={sex}
                disabled={isLoading || isError}
                aria-describedby={`${sexId}-hint`}
                onChange={(e) => {
                  setSex(e.target.value as ProfileSex | '')
                  setSaved(false)
                  save.reset()
                }}
                className="min-h-[46px] w-full max-w-[240px] rounded-xl border border-border bg-surface-2 px-3.5 py-2 font-body text-[0.9375rem] text-fg outline-none focus-visible:ring-2 focus-visible:ring-[var(--main-text)]"
              >
                <option value="">Not set</option>
                <option value="female">Female</option>
                <option value="male">Male</option>
              </select>
              <div id={`${sexId}-hint`} className="text-sm text-fg-muted" data-testid="sex-hint">
                Optional. Only changes the shape of the heart-load curve slightly; not set uses the middle one. It stays on this computer.
              </div>
            </div>
            {save.isError && (
              <p role="alert" className="m-0 font-semibold text-warn-text">
                {(save.error as Error).message}
              </p>
            )}
            <div>
              <Button type="button" disabled={unchanged || invalid || maxInvalid || save.isPending} onClick={() => save.mutate({ birth: birth || null, ...((data?.max_hr ?? null) !== maxValue && { maxHr: maxValue }), ...((data?.sex ?? '') !== sex && { sex: sex || null }) })}>
                {save.isPending ? 'Saving…' : 'Save'}
              </Button>
            </div>
          </>
        }
      />
    </Card>
  )
}
