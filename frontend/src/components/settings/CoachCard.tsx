/* Settings -> Coach: the morning digest switch (R4-11) and when it last ran. The digest
   is on by default; the server writes it, this card only turns it on or off. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type CoachSettings, fetchCoachSettings, updateCoachSettings } from '../../lib/api'
import { Card } from '../ui'

export function digestLine(data: CoachSettings, now: Date = new Date()): string {
  if (!data.coach_enabled) return 'Coach is disabled on this server'
  if (!data.digest_enabled) return 'Off'
  const { last_run_at, last_status, today_note_id } = data.digest
  if (today_note_id !== null) {
    const ran = last_run_at ? new Date(last_run_at) : null
    if (ran && ran.toDateString() === now.toDateString())
      return `Written today at ${ran.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`
    return 'Written today'
  }
  if (last_status === 'failed' && last_run_at && new Date(last_run_at).toDateString() === now.toDateString())
    return "Today's try didn't work. It tries again after the next sync."
  return "Waiting for last night's sleep to sync"
}

export function CoachCard() {
  const client = useQueryClient()
  const settings = useQuery({ queryKey: ['coach', 'settings'], queryFn: fetchCoachSettings })
  const save = useMutation({
    mutationFn: updateCoachSettings,
    onSuccess: (data) => client.setQueryData(['coach', 'settings'], data),
  })
  const data = settings.data
  const disabled = !data || !data.coach_enabled || save.isPending
  const on = !!data && data.coach_enabled && data.digest_enabled

  return (
    <Card as="section" aria-labelledby="settings-coach">
      <h2 id="settings-coach" className="mb-4 font-heading text-[1.375rem] leading-tight font-bold">
        Coach
      </h2>
      {settings.isError && <p className="m-0 font-semibold text-warn-text">Couldn't read the coach settings.</p>}
      {settings.isLoading && <p className="m-0 text-fg-muted">Checking the coach…</p>}
      {data && (
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div id="coach-digest-label" className="font-semibold">
              Morning digest
            </div>
            <p id="coach-digest-help" className="m-0 mt-1 text-sm text-fg-muted">
              Once a day, after last night's sleep syncs, the coach writes a short note on Today. Uses Sonnet; about one call a
              day.
            </p>
            <p className="m-0 mt-2 text-sm font-semibold" aria-live="polite">
              {digestLine(data)}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={on}
            aria-labelledby="coach-digest-label"
            aria-describedby="coach-digest-help"
            disabled={disabled}
            onClick={() => save.mutate({ digest_enabled: !data.digest_enabled })}
            className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full disabled:opacity-50"
          >
            <span
              aria-hidden="true"
              className={`flex h-7 w-12 items-center rounded-full border border-border p-0.5 transition-colors ${on ? 'bg-main' : 'bg-track'}`}
            >
              <span className={`size-5 rounded-full bg-surface shadow transition-transform ${on ? 'translate-x-5' : ''}`} />
            </span>
          </button>
        </div>
      )}
      {save.isError && (
        <p role="alert" className="m-0 mt-2 text-sm font-semibold text-warn-text">
          {save.error.message}
        </p>
      )}
    </Card>
  )
}
