/* "Automatic backups": on/off, time of day, catch up if missed, warn if overdue (R8.1-01).
   Reads the schedule from the shared ['backup-status'] query (passed in), saves each change with
   a PUT and updates the screen at once; a failed save puts the old value back and says so.
   With automatic backups off the other three are greyed out and read-only, with a tooltip. */

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { WhyDisabled } from '../ui'
import { ZoneRow } from './Zones'

export type BackupSchedule = { auto: boolean; time: string; catch_up: boolean; warn_stale: boolean }
type StatusWithSchedule = { schedule?: BackupSchedule; stale?: boolean }

const OFF_REASON = 'Turn on automatic backups first.'

export async function saveSchedule(patch: Partial<BackupSchedule>): Promise<BackupSchedule> {
  const res = await fetch('/api/backup/schedule', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  })
  if (!res.ok) {
    let detail = ''
    try {
      const body = await res.json()
      if (typeof body?.detail === 'string') detail = body.detail
    } catch {
      /* no body */
    }
    throw new Error(detail || "Couldn't save the backup schedule. Nothing was changed.")
  }
  return res.json()
}

/** "00:00" -> "12:00 AM" (or "00:00" in 24-hour locales). */
export function formatClock(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number)
  return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

export function describeSchedule(s: BackupSchedule): string {
  const keep = 'The newest 14 are kept, plus one per month for 6 months.'
  if (!s.auto) return `Automatic backups are off. Use Back up now to save a copy. ${keep}`
  const when = `every day at ${formatClock(s.time)}`
  return s.catch_up
    ? `A copy is saved automatically ${when}, or as soon as the app is running if that time was missed. ${keep}`
    : `A copy is saved automatically ${when}. If the computer is off then, that day is skipped. ${keep}`
}

function Switch({
  label,
  help,
  checked,
  why,
  onChange,
}: {
  label: string
  help?: string
  checked: boolean
  why: string | null
  onChange: (next: boolean) => void
}) {
  const id = useId()
  return (
    <div className={`flex items-center justify-between gap-4 py-1 ${why ? 'text-fg-muted' : ''}`}>
      <div className="min-w-0">
        <div id={`${id}-label`} className="font-semibold">
          {label}
        </div>
        {help && (
          <div id={`${id}-help`} className="text-sm text-fg-muted">
            {help}
          </div>
        )}
      </div>
      <WhyDisabled reason={why} align="end" wrapperClassName="inline-flex">
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          aria-labelledby={`${id}-label`}
          aria-describedby={help ? `${id}-help` : undefined}
          onClick={() => onChange(!checked)}
          className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full"
        >
          <span
            aria-hidden="true"
            className={`flex h-7 w-12 items-center rounded-full border border-border p-0.5 transition-colors ${checked ? 'bg-main' : 'bg-track'}`}
          >
            <span className={`size-5 rounded-full bg-surface shadow transition-transform ${checked ? 'translate-x-5' : ''}`} />
          </span>
        </button>
      </WhyDisabled>
    </div>
  )
}

export function BackupScheduleSection({ schedule, checkMinutes = 30 }: { schedule: BackupSchedule; checkMinutes?: number }) {
  const client = useQueryClient()
  const timeId = useId()
  const [error, setError] = useState<string | null>(null)
  const patchCache = (patch: Partial<BackupSchedule>, stale?: boolean) =>
    client.setQueryData<StatusWithSchedule>(['backup-status'], (old) =>
      old && old.schedule ? { ...old, schedule: { ...old.schedule, ...patch }, ...(stale === undefined ? {} : { stale }) } : old,
    )

  const save = useMutation({
    mutationFn: saveSchedule,
    onMutate: async (patch) => {
      setError(null)
      await client.cancelQueries({ queryKey: ['backup-status'] })
      const before = client.getQueryData<StatusWithSchedule>(['backup-status'])
      // The overdue warning only ever shows with auto on and warn on: hide it at once when either goes off.
      const next = { ...schedule, ...patch }
      patchCache(patch, next.auto && next.warn_stale ? undefined : false)
      return { before }
    },
    onError: (err: Error, _patch, ctx) => {
      if (ctx?.before) client.setQueryData(['backup-status'], ctx.before)
      setError(err.message)
    },
    // The server decides whether the backup is overdue, so re-read the status either way.
    onSettled: () => client.invalidateQueries({ queryKey: ['backup-status'] }),
  })

  const why = schedule.auto ? null : OFF_REASON
  const change = (patch: Partial<BackupSchedule>) => save.mutate(patch)

  return (
    <ZoneRow
      className="mt-5 border-t border-border pt-4"
      left={
        <h3 className="m-0 mb-1 text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">Automatic backups</h3>
      }
      right={
        <>
          <Switch label="Back up automatically" checked={schedule.auto} why={null} onChange={(auto) => change({ auto })} />
          <div className={`flex items-center justify-between gap-4 py-1 ${why ? 'text-fg-muted' : ''}`}>
            <label htmlFor={timeId} className="flex min-h-11 min-w-11 items-center font-semibold">
              Time
            </label>
            <WhyDisabled reason={why} align="end" wrapperClassName="inline-flex" dim={false}>
              <div className={`inline-flex ${why ? 'opacity-60' : ''}`}>
                <input
                  id={timeId}
                  type="time"
                  step={60}
                  value={schedule.time}
                  readOnly={!!why}
                  aria-disabled={!!why || undefined}
                  onChange={(e) => {
                    if (why || !/^\d\d:\d\d$/.test(e.target.value)) return
                    change({ time: e.target.value })
                  }}
                  className={`min-h-11 rounded-[10px] border border-border bg-surface px-3 text-fg ${why ? 'cursor-not-allowed' : ''}`}
                />
              </div>
            </WhyDisabled>
          </div>
          <Switch
            label="Catch up if a backup was missed"
            help={`If the computer was off or asleep at that time, back up as soon as the app is running again (within about ${checkMinutes} minutes, at most once a day).`}
            checked={schedule.catch_up}
            why={why}
            onChange={(catch_up) => change({ catch_up })}
          />
          <Switch
            label="Warn me if the last backup is over 2 days old"
            checked={schedule.warn_stale}
            why={why}
            onChange={(warn_stale) => change({ warn_stale })}
          />
          <p role="alert" className="m-0 mt-1 text-sm font-semibold text-warn-text empty:hidden">
            {error && `${error} The setting is back to what it was.`}
          </p>
        </>
      }
    />
  )
}
