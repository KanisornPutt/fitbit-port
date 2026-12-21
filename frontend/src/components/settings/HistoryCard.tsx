/* The one place to fetch older data (R8.2-01, R8.2-02, R8.2-04): a "Look back" number of
   days (saved on blur or quick choice), a live "From <date>" preview, and a "Fetch older
   data" button that runs in the background with a progress bar and a Stop button. Shorter
   look-backs never delete anything. Greyed out in demo mode (the service endpoint is hidden
   there, same signal as ServiceSwitch). Self-contained: its own fetchers, no props. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useState } from 'react'
import { formatShortDate, parseDateKey } from '../../lib/dates'
import { Button, Card, ProgressBar, StatusPill, WhyDisabled } from '../ui'
import { TakeoutImportSection } from './TakeoutImportSection'
import { CARD_CONTAINER, ZoneRow } from './Zones'
import { fetchService } from './serviceApi'
import { useAppInfo } from '../../lib/appInfo'
import { dataTypeLabel, errorSummary } from './settingsLogic'

export const MIN_DAYS = 1
export const MAX_DAYS = 3650
export const DEMO_REASON = 'Not available in demo mode'

export type SyncHistoryType = {
  data_type: string
  status: string
  oldest_fetched: string | null
  floor: string | null
  days_fetched: number | null
  error: string | null
}

export type SyncHistory = {
  lookback_days: number
  start_date: string
  earliest_data_date: string | null
  running: boolean
  /** While running: "checking" (finding how far back the account goes), then "fetching". */
  phase?: 'checking' | 'fetching' | null
  status: 'idle' | 'running' | 'stopped' | 'failed' | 'done'
  progress: { done_types: number; total_types: number; fraction: number }
  types: SyncHistoryType[]
  /** What the last run added. Kept only by the running backend, and shown only right after a
      fetch this page watched finish. */
  last_result: { from: string; to: string; lines: string[] } | null
  /** Saved: where the last fetch aimed and when it finished. */
  last_fetch: { target: string; finished_at: string; outcome: string | null } | null
  /** The oldest stored day: minute-level data, and everything else. */
  data_from: { minute: string | null; daily: string | null }
  /** Backlog item 9: the one-off steps and distance re-check, once it has run. */
  steps_repair?: { days: number; finished_at: string } | null
}

async function readError(res: Response, fallback: string): Promise<Error> {
  let detail = ''
  try {
    const body = await res.json()
    detail = typeof body.detail === 'string' ? body.detail : ''
  } catch {
    /* no body */
  }
  return new Error(detail || `${fallback} (${res.status})`)
}

export async function fetchSyncHistory(): Promise<SyncHistory> {
  const res = await fetch('/sync/history')
  if (!res.ok) throw new Error(`History status failed (${res.status})`)
  return res.json()
}

export async function saveLookback(days: number): Promise<SyncHistory> {
  const res = await fetch('/sync/history/lookback', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ days }),
  })
  if (!res.ok) throw await readError(res, 'Could not save the look-back')
  return res.json()
}

export async function startHistoryFetch(): Promise<void> {
  const res = await fetch('/sync/history/fetch', { method: 'POST' })
  if (!res.ok) throw await readError(res, 'Could not start fetching')
}

export async function stopHistoryFetch(): Promise<void> {
  const res = await fetch('/sync/history/stop', { method: 'POST' })
  if (!res.ok) throw await readError(res, 'Could not stop')
}

/** The whole-number days in `text`, or null when it is not a whole number from 1 to 3650. */
export function parseLookback(text: string): number | null {
  if (!/^\d+$/.test(text.trim())) return null
  const n = Number(text.trim())
  return n >= MIN_DAYS && n <= MAX_DAYS ? n : null
}

/** Today is day 0, so "N days" starts N calendar days before today. e.g. "Dec 10, 2025". */
export function lookbackStart(days: number, today: Date = new Date()): string {
  return dateWithYear(new Date(today.getFullYear(), today.getMonth(), today.getDate() - days))
}

/** "Sep 19, 2026" from a Date or a "YYYY-MM-DD" key. */
export function dateWithYear(value: string | Date): string {
  const d = typeof value === 'string' ? parseDateKey(value) : value
  return `${formatShortDate(d)}, ${d.getFullYear()}`
}

/** "All": days from the earliest data to today; 3650 when nothing is stored yet. */
export function allDays(earliest: string | null, today: Date = new Date()): number {
  if (!earliest) return MAX_DAYS
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const days = Math.round((t.getTime() - parseDateKey(earliest).getTime()) / 86_400_000)
  return Math.max(MIN_DAYS, Math.min(MAX_DAYS, days))
}

const inputClass = 'min-h-11 w-28 rounded-[10px] border border-border bg-surface px-3 text-fg'
const chipClass =
  'min-h-11 rounded-full border border-rule-strong bg-surface px-4 text-sm font-semibold text-fg hover:bg-surface-2 aria-disabled:opacity-60'

/** The re-check note shows for a week after it ran (a one-off note, not a lasting line). */
export function recentRepair(r: { days: number; finished_at: string } | null | undefined, now = Date.now()): boolean {
  if (!r || r.days <= 0) return false
  const at = new Date(r.finished_at).getTime()
  return Number.isFinite(at) && now - at < 7 * 24 * 60 * 60 * 1000
}

export function HistoryCard({ onGoToWipe }: { onGoToWipe?: () => void } = {}) {
  const client = useQueryClient()
  const inputId = useId()
  const helpId = useId()
  const history = useQuery({
    queryKey: ['sync-history'],
    queryFn: fetchSyncHistory,
    refetchInterval: (q) => (q.state.data?.running ? 2000 : false),
  })
  // The service endpoint 404s in demo mode (null), the same signal ServiceSwitch uses. On a
  // server (0.14, D-A3) it 404s too, so it isn't asked there and the card stays enabled.
  const appInfo = useAppInfo()
  const service = useQuery({
    queryKey: ['service'],
    queryFn: fetchService,
    retry: false,
    enabled: !appInfo.isPending && !appInfo.isServer,
  })
  const demo = !appInfo.isServer && service.data === null

  const data = history.data
  // "What was added" shows only after a fetch this page watched finish; a reload forgets it.
  const [sawRun, setSawRun] = useState(false)
  const [justFinished, setJustFinished] = useState(false)
  const liveRunning = !!data?.running
  useEffect(() => {
    if (liveRunning) {
      setSawRun(true)
      setJustFinished(false)
    } else if (sawRun) {
      setJustFinished(true)
    }
  }, [liveRunning, sawRun])
  const [draft, setDraft] = useState('')
  const serverDays = data?.lookback_days
  useEffect(() => {
    if (serverDays !== undefined) setDraft(String(serverDays))
  }, [serverDays])

  const save = useMutation({
    mutationFn: saveLookback,
    onSuccess: (next) => client.setQueryData(['sync-history'], next),
  })
  const start = useMutation({
    mutationFn: startHistoryFetch,
    onSuccess: () => client.invalidateQueries({ queryKey: ['sync-history'] }),
  })
  const stop = useMutation({
    mutationFn: stopHistoryFetch,
    onSuccess: () => client.invalidateQueries({ queryKey: ['sync-history'] }),
  })

  const parsed = parseLookback(draft)
  const invalid = draft.trim() !== '' && parsed === null
  // Before the first load the field is blank on purpose: not an input error.
  const empty = data !== undefined && draft.trim() === ''
  const why = demo ? DEMO_REASON : null

  const commit = (days: number | null) => {
    if (why || days === null || days === serverDays) return
    save.mutate(days)
  }
  const choose = (days: number) => {
    if (why) return
    setDraft(String(days))
    commit(days)
  }

  const running = !!data?.running || start.isPending
  const status = running ? 'running' : (data?.status ?? 'idle')
  let pill = null
  if (status === 'running') pill = <StatusPill status="info">Fetching…</StatusPill>
  else if (status === 'stopped') pill = <StatusPill status="warn" icon="alert">Stopped</StatusPill>
  else if (status === 'failed') pill = <StatusPill status="warn" icon="alert">Incomplete</StatusPill>
  else if (status === 'done') pill = <StatusPill status="good">Done</StatusPill>

  const label = running ? 'Fetching…' : status === 'stopped' || status === 'failed' ? 'Resume fetching' : 'Fetch older data'
  const fetchWhy = why ?? (running ? 'Already fetching.' : invalid || empty ? 'Fix the look-back first.' : null)

  const choices: { label: string; days: number }[] = [
    { label: '90 days', days: 90 },
    { label: '1 year', days: 365 },
    { label: '2 years', days: 730 },
    { label: 'All', days: allDays(data?.earliest_data_date ?? null) },
  ]
  const errorText = save.isError
    ? (save.error as Error).message
    : start.isError
      ? (start.error as Error).message
      : stop.isError
        ? (stop.error as Error).message
        : history.isError
          ? 'Could not read the history status.'
          : null
  const failedTypes = (data?.types ?? []).filter((t) => t.status === 'failed')
  const progress = data?.progress

  return (
    <Card as="section" id="sec-history" aria-labelledby="settings-history" className={CARD_CONTAINER}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="settings-history" className="font-heading text-[1.375rem] leading-tight font-bold">
          History
        </h2>
        {pill}
      </div>

      <ZoneRow
        first
        left={
        <p className="m-0 max-w-[52ch] text-[0.9375rem] text-fg">
          Choose how far back to fetch your data. Older days come in as small per-minute summaries, so they download
          quickly. It stays on this computer and can be stopped and resumed.
        </p>

        }
        right={
          <>
          <div className="mt-4 flex flex-wrap items-start gap-x-6 gap-y-3">
            <div>
              <label htmlFor={inputId} className="block text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">
                Look back (days)
              </label>
              <WhyDisabled reason={why} wrapperClassName="mt-1 inline-flex" dim={false}>
                <div className={`inline-flex ${why ? 'opacity-60' : ''}`}>
                  <input
                    id={inputId}
                    type="number"
                    inputMode="numeric"
                    min={MIN_DAYS}
                    max={MAX_DAYS}
                    value={draft}
                    readOnly={!!why}
                    aria-disabled={!!why || undefined}
                    aria-invalid={invalid || empty || undefined}
                    aria-describedby={helpId}
                    onChange={(e) => !why && setDraft(e.target.value)}
                    onBlur={() => commit(parsed)}
                    onKeyDown={(e) => e.key === 'Enter' && commit(parsed)}
                    className={`${inputClass} ${why ? 'cursor-not-allowed' : ''}`}
                  />
                </div>
              </WhyDisabled>
              <p id={helpId} aria-live="polite" className="m-0 mt-1 min-h-5 text-sm text-fg-muted">
                {invalid || empty ? (
                  <span className="font-semibold text-warn-text">
                    Enter a whole number from {MIN_DAYS} to {MAX_DAYS}. Not saved.
                  </span>
                ) : parsed !== null ? (
                  <>
                    From <strong className="text-fg">{lookbackStart(parsed)}</strong>
                  </>
                ) : null}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-6" role="group" aria-label="Quick choices">
              {choices.map((c) => (
                <WhyDisabled key={c.label} reason={why}>
                  <button type="button" className={chipClass} onClick={() => choose(c.days)}>
                    {c.label}
                  </button>
                </WhyDisabled>
              ))}
            </div>
          </div>

          <p className="m-0 mt-3 max-w-[60ch] text-sm text-fg-muted">
            A shorter look-back never deletes anything. It only changes how far back a future sync reaches. To remove old
            minute detail, use the "Free up space" button under Backups.
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <WhyDisabled reason={fetchWhy} dim={false}>
              <Button type="button" onClick={() => start.mutate()}>
                {label}
              </Button>
            </WhyDisabled>
            {running && (
              <button
                type="button"
                disabled={stop.isPending}
                onClick={() => stop.mutate()}
                className="min-h-11 rounded-full border border-rule-strong px-5 font-semibold text-fg hover:bg-surface-2 disabled:opacity-60"
              >
                Stop
              </button>
            )}
          </div>

          {running && progress && (
            <div className="mt-4">
              <div
                role="progressbar"
                aria-label="Fetching older data"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(progress.fraction * 100)}
              >
                <ProgressBar progress={progress.fraction} />
              </div>
              <p className="m-0 mt-1 text-sm text-fg-muted">
                {data?.phase === 'checking'
                  ? 'Checking how far back your data goes…'
                  : `${progress.done_types} of ${progress.total_types} data types · ${Math.round(progress.fraction * 100)}%`}
              </p>
            </div>
          )}

          <p aria-live="polite" className="m-0 mt-2 text-sm font-semibold text-warn-text empty:hidden">
            {errorText}
          </p>

          {status === 'stopped' && (
            <p className="m-0 mt-3 text-sm text-fg-muted">
              Stopped. Nothing is lost: press Resume fetching to carry on from where each type left off.
            </p>
          )}
          {status === 'failed' && (
            <p className="m-0 mt-3 text-sm text-fg-muted">
              {failedTypes.length > 0
                ? `${failedTypes.map((t) => `${dataTypeLabel(t.data_type)} (${errorSummary(t.error ?? undefined)})`).join(', ')} did not finish. `
                : 'Something went wrong. '}
              Resume fetching continues from where each type stopped.
            </p>
          )}

          {!running && justFinished && data?.last_result && (
            <div className="mt-4 rounded-[10px] border border-border bg-surface-2 px-4 py-3" role="status">
              {data.last_result.lines.length > 0 ? (
                <>
                  <p className="m-0 text-sm font-semibold">
                    Just updated{' '}
                    {data.last_result.from === data.last_result.to
                      ? dateWithYear(data.last_result.from)
                      : `${dateWithYear(data.last_result.from)} – ${dateWithYear(data.last_result.to)}`}
                  </p>
                  <ul className="m-0 mt-1 list-none p-0 text-sm text-fg-muted">
                    {data.last_result.lines.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="m-0 text-sm">Nothing older on Google: your data already goes back as far as it can.</p>
              )}
            </div>
          )}

          </>
        }
      />

      {data && (data.data_from.minute || data.data_from.daily || data.last_fetch) && (
        <ZoneRow
          className="mt-4 border-t border-border pt-4"
          left={<div className="mb-1 text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">On this computer</div>}
          right={
          <ul className="m-0 list-none p-0 text-sm">
            {data.data_from.minute && data.data_from.minute === data.data_from.daily ? (
              <li className="py-1">
                Your data goes back to <strong>{dateWithYear(data.data_from.minute)}</strong>
              </li>
            ) : (
              <>
                {data.data_from.minute && (
                  <li className="py-1">
                    Oldest minute detail: <strong>{dateWithYear(data.data_from.minute)}</strong>
                  </li>
                )}
                {data.data_from.daily && (
                  <li className="py-1">
                    Oldest daily data (workouts, totals): <strong>{dateWithYear(data.data_from.daily)}</strong>
                  </li>
                )}
              </>
            )}
            {recentRepair(data.steps_repair) && (
              <li className="py-1 text-fg-muted">
                Steps and distance re-checked for {data.steps_repair!.days} days, on{' '}
                {formatShortDate(new Date(data.steps_repair!.finished_at))}
              </li>
            )}
            {data.last_fetch && (
              <li className="py-1 text-fg-muted">
                Last fetch aimed for {dateWithYear(data.last_fetch.target)}, on{' '}
                {formatShortDate(new Date(data.last_fetch.finished_at))}
                {data.last_fetch.outcome && data.last_fetch.outcome !== 'done' ? ` (${data.last_fetch.outcome})` : ''}
              </li>
            )}
          </ul>
          }
        />
      )}

      <TakeoutImportSection onGoToWipe={onGoToWipe} disabledReason={why} />
    </Card>
  )
}
