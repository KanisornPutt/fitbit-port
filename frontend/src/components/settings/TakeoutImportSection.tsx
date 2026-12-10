/* "Import a Fitbit export (Google Takeout)": the path of the downloaded .zip (or its
   unzipped folder) on this computer, a background import, and per-type progress in
   plain words. Lives inside the History card. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { plural } from '../../lib/format'
import { Button, StatusPill, WhyDisabled } from '../ui'
import { pickPath } from './BackupFolderRow'
import { ZoneRow } from './Zones'

export type TakeoutType = {
  type: string
  label: string
  status: 'pending' | 'running' | 'done' | 'failed' | 'absent'
  rows_imported: number
  skipped_existing: number
  first_date: string | null
  last_date: string | null
  files_total: number
  files_done: number
  errors: string[]
}

export type TakeoutProgress = {
  running: boolean
  status: 'idle' | 'running' | 'done' | 'failed'
  path: string | null
  unknown_count: number
  unknown_files: string[]
  error: string | null
  types: TakeoutType[]
}

export async function fetchTakeout(): Promise<TakeoutProgress> {
  const res = await fetch('/api/takeout/import')
  if (!res.ok) throw new Error(`Import status failed (${res.status})`)
  return res.json()
}

export async function startTakeout(path: string): Promise<void> {
  const res = await fetch('/api/takeout/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path }),
  })
  if (!res.ok) {
    let detail = ''
    try {
      detail = (await res.json()).detail ?? ''
    } catch {
      /* no body */
    }
    throw new Error(typeof detail === 'string' && detail ? detail : `Could not start the import (${res.status})`)
  }
}

function day(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

function rowText(t: TakeoutType): { text: string; tone: string } {
  if (t.status === 'running') return { text: 'In progress', tone: 'font-semibold text-ink-text' }
  if (t.status === 'failed') return { text: 'Did not finish', tone: 'font-semibold text-warn-text' }
  if (t.status === 'done') {
    const parts: string[] = []
    if (t.rows_imported > 0) {
      parts.push(plural(t.rows_imported, 'row') + ' added')
      if (t.first_date && t.last_date) parts.push(`${day(t.first_date)} to ${day(t.last_date)}`)
    } else {
      parts.push('Nothing new to add')
    }
    if (t.skipped_existing > 0) parts.push(`${plural(t.skipped_existing, 'row')} left as is (already synced)`)
    return { text: parts.join(' · '), tone: 'text-fg-muted' }
  }
  return { text: 'Waiting', tone: 'text-fg-muted' }
}

export function TakeoutImportSection() {
  const client = useQueryClient()
  const [path, setPath] = useState('')
  const progress = useQuery({
    queryKey: ['takeout-import'],
    queryFn: fetchTakeout,
    refetchInterval: (q) => (q.state.data?.running ? 2000 : false),
  })
  const start = useMutation({
    mutationFn: () => startTakeout(path.trim()),
    onSuccess: () => client.invalidateQueries({ queryKey: ['takeout-import'] }),
  })

  const data = progress.data
  const running = !!data?.running || start.isPending
  const status = running ? 'running' : (data?.status ?? 'idle')
  // Only types the export actually contains are worth listing.
  const listed = (data?.types ?? []).filter((t) => t.status !== 'absent' && t.status !== 'pending')
  const withErrors = listed.filter((t) => t.errors.length > 0)

  let pill = null
  if (status === 'running') pill = <StatusPill status="info">Importing…</StatusPill>
  else if (status === 'failed') pill = <StatusPill status="warn" icon="alert">Import incomplete</StatusPill>
  else if (status === 'done') pill = <StatusPill status="good">Import done</StatusPill>

  const pick = useMutation({
    mutationFn: (kind: 'zip' | 'folder') => pickPath(`/api/takeout/pick/${kind}`),
    onSuccess: (r) => {
      if (r.path) setPath(r.path)
    },
  })

  const label = running ? 'Importing…' : status === 'failed' ? 'Resume import' : 'Import'
  const canStart = !running && path.trim().length > 0
  const errorText = start.isError ? (start.error as Error).message : pick.isError ? (pick.error as Error).message : null

  return (
    <ZoneRow
      className="mt-6 border-t border-border pt-5"
      role="group"
      aria-labelledby="settings-takeout-import"
      left={
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h3 id="settings-takeout-import" className="m-0 font-heading text-lg leading-tight font-bold">
              Import a Fitbit export (Google Takeout)
            </h3>
            {pill}
          </div>
          <p className="m-0 max-w-[60ch] text-[0.9375rem] text-fg">
            For data from before the Google Health API holds it. Choose the downloaded .zip (or its unzipped folder), or type where it is
            on this computer. It is read in place, never uploaded or copied, and only fills days the app has no data for.
          </p>
          <p className="m-0 mt-2 max-w-[60ch] rounded-lg bg-surface-2 px-3 py-2 text-sm text-fg-muted">
            <span className="font-semibold text-fg">Untested:</span> built from the export's documented format and not yet
            tried on a real export. Times or units may be off for some data types, so check a few imported days afterwards.
          </p>

        </>
      }
      right={
        <>
          <form
            className="mt-4 flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault()
              if (canStart) start.mutate()
            }}
          >
            <label className="grid min-w-0 flex-1 basis-72 gap-1.5 text-sm font-semibold text-fg-muted">
              Path to the export
              <input
                type="text"
                value={path}
                onChange={(e) => setPath(e.target.value)}
                placeholder="/home/you/Downloads/takeout-20260101T000000Z-001.zip"
                autoComplete="off"
                spellCheck={false}
                className="min-h-[46px] w-full rounded-xl border border-border bg-transparent px-3.5 py-2 font-body text-[0.9375rem] font-normal text-fg outline-none focus-visible:ring-2 focus-visible:ring-[var(--main-text)]"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              {(['zip', 'folder'] as const).map((kind) => (
                <WhyDisabled key={kind} reason={running && 'An import is running.'}>
                  <button
                    type="button"
                    disabled={pick.isPending}
                    onClick={() => pick.mutate(kind)}
                    className="min-h-11 rounded-full border-[1.5px] border-rule-strong px-[18px] text-sm font-semibold text-fg hover:bg-surface-2 disabled:opacity-45"
                  >
                    {kind === 'zip' ? 'Choose .zip…' : 'Choose folder…'}
                  </button>
                </WhyDisabled>
              ))}
              <WhyDisabled
                reason={running ? 'An import is already running.' : !path.trim() && 'Choose the export or type its path first.'}
                dim={false}
              >
                <Button type="submit">{label}</Button>
              </WhyDisabled>
            </div>
          </form>

          <p aria-live="polite" className="m-0 mt-2 text-sm font-semibold text-warn-text empty:hidden">
            {errorText ?? (data?.error ? data.error : null)}
          </p>

          <details className="mt-3 text-sm text-fg-muted">
            <summary className="min-h-[44px] cursor-pointer py-2.5 font-semibold text-fg">How to get the export</summary>
            <ol className="m-0 grid max-w-[60ch] gap-1 pl-5">
              <li>Open takeout.google.com and choose "Deselect all", then tick only Fitbit (or Google Health).</li>
              <li>Create the export, wait for the email, and download the .zip to this computer.</li>
              <li>Paste its full path above. Keep the file private: it holds your personal health data.</li>
            </ol>
            <p className="m-0 mt-1">More detail: docs/guides/takeout-import.md</p>
          </details>

          {status === 'done' && (
            <p className="m-0 mt-3 text-sm text-fg-muted">
              Done. Your trends and baselines now include the older history. Days that were already synced were left alone.
            </p>
          )}
          {status === 'failed' && (
            <p className="m-0 mt-3 text-sm text-fg-muted">
              Some parts did not finish. Press Resume to continue; finished files are skipped.
            </p>
          )}

          {listed.length > 0 && (
            <div className="mt-4">
              <div className="mb-1 text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">
                By data type · {plural(listed.length, 'type')}
              </div>
              <ul className="m-0 list-none p-0">
                {listed.map((t) => {
                  const { text, tone } = rowText(t)
                  return (
                    <li
                      key={t.type}
                      className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-b border-border py-2.5 last:border-0"
                    >
                      <span className="font-medium">{t.label}</span>
                      <span className={`text-sm ${tone}`}>{text}</span>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}

          {withErrors.length > 0 && (
            <div className="mt-3 text-sm text-warn-text">
              <div className="font-semibold">Some files could not be read</div>
              <ul className="m-0 mt-1 list-disc pl-5">
                {withErrors.flatMap((t) => t.errors.map((e) => <li key={`${t.type}-${e}`}>{t.label}: {e}</li>))}
              </ul>
            </div>
          )}

          {data && data.unknown_count > 0 && status !== 'idle' && (
            <p className="m-0 mt-3 text-sm text-fg-muted">
              {plural(data.unknown_count, 'file')} in the export {data.unknown_count === 1 ? 'was' : 'were'} not recognised
              and skipped
              {data.unknown_files.length > 0 ? `, for example ${data.unknown_files.slice(0, 3).join(', ')}` : ''}.
            </p>
          )}
        </>
      }
    />
  )
}
