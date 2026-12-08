/* "Keep minute-level detail for the last N years" (R8-07). Default: keep everything.
   Choosing a limit asks first; the server backs up, saves each old day's derived
   numbers, removes older minute rows and compacts the file. Rendered inside BackupCard. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Button } from '../ui'
import { formatBytes } from './BackupCard'

export type MinuteDetailChoice = { years: number; cutoff: string; rows: number; approx_bytes_freed: number }
export type MinuteDetail = {
  keep_years: number
  cutoff_applied: string | null
  db_bytes: number
  approximate: boolean
  choices: MinuteDetailChoice[]
}
export type MinuteDetailResult = {
  keep_years: number
  cutoff: string | null
  removed: Record<string, number>
  backup: string | null
  bytes_before: number
  bytes_after: number
}

export async function fetchMinuteDetail(): Promise<MinuteDetail> {
  const res = await fetch('/api/backup/minute-detail')
  if (!res.ok) throw new Error(`Couldn't read the minute-detail setting (${res.status})`)
  return res.json()
}

export async function saveMinuteDetail(keepYears: number): Promise<MinuteDetailResult> {
  const res = await fetch('/api/backup/minute-detail', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ keep_years: keepYears }),
  })
  if (!res.ok) {
    let detail = ''
    try {
      detail = (await res.json()).detail ?? ''
    } catch {
      /* not JSON */
    }
    throw new Error(detail || `Saving failed (${res.status})`)
  }
  return res.json()
}

const yearsLabel = (n: number) => (n === 0 ? 'Keep everything' : n === 1 ? 'Last 1 year' : `Last ${n} years`)

export function MinuteDetailSection() {
  const client = useQueryClient()
  const detail = useQuery({ queryKey: ['minute-detail'], queryFn: fetchMinuteDetail })
  const [pending, setPending] = useState<number | null>(null)
  const save = useMutation({
    mutationFn: saveMinuteDetail,
    onSuccess: () => {
      setPending(null)
      client.invalidateQueries({ queryKey: ['minute-detail'] })
      client.invalidateQueries({ queryKey: ['backup-status'] })
    },
  })
  const data = detail.data
  if (!data) return null

  const choice = (years: number) => data.choices.find((c) => c.years === years)
  const pendingChoice = pending ? choice(pending) : undefined

  const onChange = (years: number) => {
    save.reset()
    if (years === data.keep_years) return setPending(null)
    // Keep everything never deletes: no confirmation needed.
    if (years === 0) return save.mutate(0)
    // Nothing that old yet: nothing is removed and no backup is made, so no warning.
    if (choice(years)?.rows === 0) return save.mutate(years)
    setPending(years)
  }

  return (
    <div className="mt-5 border-t border-rule pt-4">
      <h3 id="settings-minute-detail" className="m-0 font-heading text-lg font-bold">
        Minute-level detail
      </h3>
      <p className="m-0 mt-1 text-sm text-fg-muted">
        Steps, heart rate and other per-minute data make up almost all of the database ({formatBytes(data.db_bytes)} now).
        Daily summaries, sleep, vitals, workouts, journal and goals are never removed.
      </p>
      <label className="mt-3 flex flex-wrap items-center gap-3 text-sm font-semibold">
        Keep minute-level detail for
        <select
          aria-describedby="minute-detail-hint"
          value={data.keep_years}
          disabled={save.isPending}
          onChange={(e) => onChange(Number(e.target.value))}
          className="min-h-11 rounded-full border border-rule-strong bg-surface px-4 text-fg"
        >
          <option value={0}>{yearsLabel(0)}</option>
          {data.choices.map((c) => (
            <option key={c.years} value={c.years}>
              {yearsLabel(c.years)} — frees about {formatBytes(c.approx_bytes_freed)}
            </option>
          ))}
        </select>
      </label>
      <p id="minute-detail-hint" className="m-0 mt-2 text-sm text-fg-muted">
        Sizes are approximate. Default is to keep everything, so the database keeps growing.
        {data.cutoff_applied && ` Minute detail before ${data.cutoff_applied} has been removed.`}
      </p>

      {pending !== null && pendingChoice && (
        <div
          role="alertdialog"
          aria-label={`Keep minute-level detail for ${pending} years?`}
          className="mt-3 flex flex-wrap items-center gap-3 rounded-[14px] bg-surface-2 p-3"
        >
          <span className="text-[0.9375rem] font-semibold text-fg">
            Remove minute-level detail before {pendingChoice.cutoff}, freeing about {formatBytes(pendingChoice.approx_bytes_freed)}?
            This can't be undone, except by restoring a backup. A backup is made first.
          </span>
          <Button type="button" disabled={save.isPending} onClick={() => save.mutate(pending)}>
            {save.isPending ? 'Backing up and removing…' : 'Back up and remove'}
          </Button>
          <button
            type="button"
            disabled={save.isPending}
            onClick={() => setPending(null)}
            className="min-h-11 rounded-full px-3.5 text-sm font-semibold text-fg-muted hover:text-fg"
          >
            Cancel
          </button>
        </div>
      )}
      {save.isError && (
        <p role="alert" className="m-0 mt-2 text-sm font-semibold text-warn-text">
          {save.error.message}
        </p>
      )}
      {save.isSuccess && save.data.bytes_after !== save.data.bytes_before && (
        <p role="status" className="m-0 mt-2 text-sm font-semibold text-good-text">
          Done: {formatBytes(save.data.bytes_before)} to {formatBytes(save.data.bytes_after)}.
        </p>
      )}
    </div>
  )
}
