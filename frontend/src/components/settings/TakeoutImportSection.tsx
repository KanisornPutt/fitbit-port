/* Import from Google Takeout (requirements-takeout-import.md RT-06), a section of the History card.
   Choose the export (.zip parts or the extracted folder) -> Check (whose export it is, what it would
   add) -> account result (refusal with Go to Wipe data, or the one-time "is this yours?" question)
   -> preview table -> Import -> progress bar with Stop -> a summary of what was added. It only
   fills gaps; the database wins. Everything runs on this computer: the export is read in place. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useState } from 'react'
import { uploadFile, useAppInfo } from '../../lib/appInfo'
import { formatShortDate, parseDateKey } from '../../lib/dates'
import { Button, ProgressBar, StatusPill, WhyDisabled } from '../ui'
import { ZoneRow } from './Zones'

export type TakeoutAccount = {
  result: 'match' | 'refused' | 'ask'
  how: 'id' | 'shared_ids' | 'steps' | 'nothing_to_compare'
  message?: string
}
export type TakeoutType = {
  type: string
  label: string
  first: string
  last: string
  new_days: number
  new_items: number
  items_are: string | null
}
export type TakeoutCheck = { account: TakeoutAccount; files: number; types: TakeoutType[]; nothing_new: boolean | null }
export type TakeoutStatus = {
  running: boolean
  phase: 'waiting' | 'backup' | 'importing' | null
  status: 'idle' | 'running' | 'done' | 'stopped' | 'failed'
  files_done: number
  files_total: number
  fraction: number
  current_type: string | null
  error: string | null
  last_result: { lines: string[]; types: TakeoutType[]; finished_at: string } | null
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

class PickerUnavailable extends Error {}

async function post<T>(url: string, body: unknown, fallback: string): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  })
  if (!res.ok) throw await readError(res, fallback)
  return res.json()
}

export async function pickTakeout(kind: 'zip' | 'folder'): Promise<{ paths?: string[]; cancelled?: boolean }> {
  const res = await fetch('/api/takeout/pick', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind }),
  })
  if (res.status === 501) throw new PickerUnavailable((await readError(res, 'No picker')).message)
  if (!res.ok) throw await readError(res, "Couldn't open the file picker")
  return res.json()
}

export const checkTakeout = (paths: string[]) => post<TakeoutCheck>('/api/takeout/check', { paths }, "Couldn't check that export")
export const startTakeoutImport = (v: { paths: string[]; confirmed_owner: boolean }) =>
  post<TakeoutStatus>('/api/takeout/import', v, "Couldn't start the import")
export const stopTakeoutImport = () => post('/api/takeout/stop', {}, "Couldn't stop")
export async function fetchTakeoutStatus(): Promise<TakeoutStatus> {
  const res = await fetch('/api/takeout/status')
  if (!res.ok) throw await readError(res, "Couldn't read the import status")
  return res.json()
}

const dateWithYear = (key: string) => {
  const d = parseDateKey(key)
  return `${formatShortDate(d)}, ${d.getFullYear()}`
}

/** "3 new days", "2 new sleeps", or null when nothing is new. */
export function newText(t: TakeoutType): string | null {
  if (t.items_are) {
    const n = t.new_items
    return n ? `${n} new ${n === 1 ? t.items_are.replace(/s$/, '') : t.items_are}` : null
  }
  return t.new_days ? `${t.new_days} new day${t.new_days === 1 ? '' : 's'}` : null
}

const chipClass =
  'min-h-11 rounded-full border border-rule-strong bg-surface px-5 font-semibold text-fg hover:bg-surface-2 disabled:opacity-60'

const pathList = (text: string) =>
  text
    .split('\n')
    .map((p) => p.trim())
    .filter(Boolean)

export function TakeoutImportSection({
  onGoToWipe,
  disabledReason = null,
}: {
  onGoToWipe?: () => void
  /** Why the section is off (demo mode), or null. */
  disabledReason?: string | null
}) {
  const client = useQueryClient()
  const { isServer } = useAppInfo()
  const uploadId = useId()
  const pathId = useId()
  const [paths, setPaths] = useState<string[]>([])
  const [manual, setManual] = useState(false)
  const [manualText, setManualText] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [sawRun, setSawRun] = useState(false)

  const status = useQuery({
    queryKey: ['takeout-status'],
    queryFn: fetchTakeoutStatus,
    refetchInterval: (q) => (q.state.data?.running ? 1500 : false),
    enabled: !disabledReason,
    retry: false,
  })
  const live = status.data
  const running = !!live?.running

  const check = useMutation({ mutationFn: checkTakeout })
  const pick = useMutation({
    mutationFn: pickTakeout,
    onSuccess: (r) => {
      if (r.paths?.length) runCheck(r.paths)
    },
    onError: (e) => {
      if (e instanceof PickerUnavailable) setManual(true)
    },
  })
  const upload = useMutation({
    mutationFn: (file: File) => uploadFile<{ paths: string[] }>('/api/takeout/upload', file),
    onSuccess: (r) => runCheck(r.paths),
  })
  const start = useMutation({
    mutationFn: startTakeoutImport,
    onSuccess: (next) => {
      setSawRun(true)
      client.setQueryData(['takeout-status'], next)
      void client.invalidateQueries({ queryKey: ['takeout-status'] })
    },
  })
  const stop = useMutation({
    mutationFn: stopTakeoutImport,
    onSuccess: () => client.invalidateQueries({ queryKey: ['takeout-status'] }),
  })

  const runCheck = (chosen: string[]) => {
    setPaths(chosen)
    setConfirmed(false)
    start.reset()
    check.mutate(chosen)
  }

  // When an import this page watched ends, every page reads the new data.
  useEffect(() => {
    if (running) setSawRun(true)
  }, [running])
  const finished = sawRun && !running && live && live.status !== 'idle'
  useEffect(() => {
    if (finished) void client.invalidateQueries()
  }, [finished, client])

  const result = check.data
  const account = result?.account
  const refused = account?.result === 'refused'
  const asks = account?.result === 'ask'
  const nothingNew = result?.nothing_new === true
  const showPreview = !!result && !refused && !running && !finished
  const importWhy = disabledReason
    ? disabledReason
    : nothingNew
      ? 'There is nothing new to import.'
      : asks && !confirmed
        ? 'Confirm the export is yours first.'
        : null
  const errorText = [upload, pick, check, start, stop].find((m) => m.isError && !(m.error instanceof PickerUnavailable))
    ?.error as Error | undefined

  let pill = null
  if (running) pill = <StatusPill status="info">Importing…</StatusPill>
  else if (finished && live?.status === 'done') pill = <StatusPill status="good">Imported</StatusPill>
  else if (finished && live?.status === 'stopped') pill = <StatusPill status="warn" icon="alert">Stopped</StatusPill>
  else if (finished && live?.status === 'failed') pill = <StatusPill status="warn" icon="alert">Not finished</StatusPill>

  const busy = pick.isPending || check.isPending || start.isPending || upload.isPending

  return (
    <ZoneRow
      id="sec-takeout"
      className="mt-4 border-t border-border pt-4"
      left={
        <>
          <div className="flex flex-wrap items-center gap-3">
            <h3 className="m-0 font-heading text-lg font-bold">Import from Google Takeout</h3>
            {pill}
          </div>
          <p className="m-0 mt-1 max-w-[52ch] text-sm text-fg-muted">
            Fills gaps from a Google Health export you downloaded. It only adds what this app doesn't have: anything
            already fetched from Google stays as it is. The file is read in place and never copied.
          </p>
        </>
      }
      right={
        <>
          {!running && isServer && (
            <div>
              <label htmlFor={uploadId} className="block text-sm font-semibold text-fg">
                Upload the export (.zip)
              </label>
              <input
                id={uploadId}
                type="file"
                accept=".zip"
                disabled={busy || !!disabledReason}
                className="mt-1 block min-h-11 w-full text-sm"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) upload.mutate(file)
                  e.target.value = ''
                }}
              />
              {upload.isPending && (
                <p role="status" className="m-0 mt-2 text-sm text-fg-muted">
                  Uploading…
                </p>
              )}
            </div>
          )}
          {!running && !isServer && (
            <div className="flex flex-wrap items-center gap-3">
              <WhyDisabled reason={disabledReason} dim={false}>
                <Button type="button" disabled={busy} onClick={() => pick.mutate('zip')}>
                  {check.isPending ? 'Checking…' : 'Choose export…'}
                </Button>
              </WhyDisabled>
              <WhyDisabled reason={disabledReason}>
                <button type="button" className={chipClass} disabled={busy} onClick={() => pick.mutate('folder')}>
                  Choose a folder instead
                </button>
              </WhyDisabled>
            </div>
          )}
          {!running && !isServer && (
            <p className="m-0 mt-2 max-w-[60ch] text-sm text-fg-muted">
              Choose the .zip as downloaded, or several parts at once if Google split it, or the extracted folder.
            </p>
          )}

          {manual && !running && !isServer && (
            <div className="mt-3">
              <label htmlFor={pathId} className="block text-sm font-semibold text-fg">
                The picker isn't available here. Type the path (one per line)
              </label>
              <textarea
                id={pathId}
                rows={2}
                value={manualText}
                onChange={(e) => setManualText(e.target.value)}
                className="mt-1 w-full rounded-[10px] border border-border bg-surface px-3 py-2 text-fg"
              />
              <button
                type="button"
                className={`${chipClass} mt-2`}
                disabled={busy || pathList(manualText).length === 0}
                onClick={() => runCheck(pathList(manualText))}
              >
                Check
              </button>
            </div>
          )}

          {check.isPending && (
            <p role="status" className="m-0 mt-3 text-sm text-fg-muted">
              Checking the export… this can take a little while for a big one.
            </p>
          )}

          {refused && !running && (
            <div role="alert" className="mt-3 rounded-xl bg-attention-bg px-3.5 py-2.5 text-sm font-semibold text-attention-text">
              <p className="m-0">{account?.message}</p>
              {onGoToWipe && (
                <button
                  type="button"
                  onClick={onGoToWipe}
                  className="mt-2 min-h-11 rounded-full border-[1.5px] border-attention px-[18px] font-semibold"
                >
                  Go to Wipe data
                </button>
              )}
            </div>
          )}

          {showPreview && (
            <div className="mt-3 text-sm">
              {asks && (
                <label className="mb-3 flex items-start gap-2 rounded-xl bg-surface-2 px-3.5 py-2.5 font-semibold">
                  <input
                    type="checkbox"
                    className="mt-1 size-4"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                  />
                  <span>
                    Is this export from the account connected now?
                    <span className="block font-normal text-fg-muted">
                      Nothing in your data can confirm it, so tick this if it is.
                    </span>
                  </span>
                </label>
              )}
              {nothingNew ? (
                <p role="status" className="m-0 font-semibold">
                  This export has nothing the app doesn't already have.
                </p>
              ) : (
                <table className="w-full border-collapse text-left">
                  <caption className="mb-1 text-left text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">
                    What it would add
                  </caption>
                  <thead>
                    <tr className="text-fg-muted">
                      <th scope="col" className="py-1 pr-3 font-semibold">Data</th>
                      <th scope="col" className="py-1 pr-3 font-semibold">In the export</th>
                      <th scope="col" className="py-1 font-semibold">New</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result!.types.map((t) => (
                      <tr key={t.type} className="border-t border-border">
                        <th scope="row" className="py-1 pr-3 font-normal capitalize">{t.label}</th>
                        <td className="py-1 pr-3 text-fg-muted">
                          {t.first === t.last ? dateWithYear(t.first) : `${dateWithYear(t.first)} – ${dateWithYear(t.last)}`}
                        </td>
                        <td className="py-1">{newText(t) ?? <span className="text-fg-muted">nothing new</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {!nothingNew && (
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <WhyDisabled reason={importWhy} dim={false}>
                    <Button
                      type="button"
                      disabled={start.isPending}
                      onClick={() => start.mutate({ paths, confirmed_owner: confirmed })}
                    >
                      {start.isPending ? 'Starting…' : 'Import'}
                    </Button>
                  </WhyDisabled>
                  <span className="text-fg-muted">A backup of your data is made first.</span>
                </div>
              )}
            </div>
          )}

          {running && live && (
            <div className="mt-3">
              <div className="flex flex-wrap items-center gap-3">
                <p className="m-0 text-sm font-semibold">
                  {live.phase === 'backup' || live.phase === 'waiting'
                    ? 'Making a safety backup first…'
                    : 'Importing from your Takeout export…'}
                </p>
                <button
                  type="button"
                  disabled={stop.isPending}
                  onClick={() => stop.mutate()}
                  className="min-h-11 rounded-full border border-rule-strong px-5 font-semibold text-fg hover:bg-surface-2 disabled:opacity-60"
                >
                  Stop
                </button>
              </div>
              <div
                className="mt-2"
                role="progressbar"
                aria-label="Importing from Google Takeout"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(live.fraction * 100)}
              >
                <ProgressBar progress={live.fraction} />
              </div>
              <p className="m-0 mt-1 text-sm text-fg-muted">
                {live.files_total > 0
                  ? `${live.files_done} of ${live.files_total} files · ${Math.round(live.fraction * 100)}%${live.current_type ? ` · ${live.current_type}` : ''}`
                  : 'Starting…'}
              </p>
            </div>
          )}

          {finished && live && (
            <div role="status" className="mt-3 rounded-[10px] border border-border bg-surface-2 px-4 py-3 text-sm">
              {live.status === 'failed' ? (
                <p className="m-0 font-semibold text-warn-text">{live.error ?? 'The import did not finish.'}</p>
              ) : (
                <>
                  <p className="m-0 font-semibold">
                    {live.status === 'stopped' ? 'Stopped. Added so far' : 'Done. Added'}
                    {live.last_result && live.last_result.lines.length > 0 ? `: ${live.last_result.lines.join(', ')}.` : ': nothing new.'}
                  </p>
                  {live.status === 'stopped' && (
                    <p className="m-0 mt-1 text-fg-muted">Nothing is lost. Choose the export again and Import to carry on.</p>
                  )}
                </>
              )}
            </div>
          )}

          <p aria-live="polite" className="m-0 mt-2 text-sm font-semibold text-warn-text empty:hidden">
            {errorText?.message}
          </p>
        </>
      }
    />
  )
}
