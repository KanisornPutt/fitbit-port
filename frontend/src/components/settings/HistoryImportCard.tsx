/* One-time "Import full history": fetches everything the Google Health API
   will return from before the oldest data already stored, in chunks, with
   per-type progress. Opt-in and resumable. Self-contained: its own fetchers,
   no props. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { plural } from '../../lib/format'
import { Button, Card, StatusPill, WhyDisabled } from '../ui'
import { TakeoutImportSection } from './TakeoutImportSection'
import { dataTypeLabel, errorSummary } from './settingsLogic'

export type HistoryImportType = {
  data_type: string
  status: 'pending' | 'running' | 'done' | 'failed'
  oldest_fetched: string | null
  earliest_available: string | null
  updated_at: string | null
  error: string | null
}

export type HistoryImportProgress = {
  running: boolean
  status: 'idle' | 'running' | 'done' | 'failed'
  types: HistoryImportType[]
}

export async function fetchHistoryImport(): Promise<HistoryImportProgress> {
  const res = await fetch('/sync/history-import')
  if (!res.ok) throw new Error(`History import status failed (${res.status})`)
  return res.json()
}

export async function startHistoryImport(): Promise<void> {
  const res = await fetch('/sync/history-import', { method: 'POST' })
  if (!res.ok) {
    let detail = ''
    try {
      detail = (await res.json()).detail ?? ''
    } catch {
      /* no body */
    }
    throw new Error(detail || `Could not start the import (${res.status})`)
  }
}

function formatDay(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

function rowText(t: HistoryImportType): { text: string; tone: string } {
  switch (t.status) {
    case 'done':
      return { text: 'Done', tone: 'text-fg-muted' }
    case 'failed':
      return { text: errorSummary(t.error ?? undefined), tone: 'font-semibold text-warn-text' }
    case 'running':
      return {
        text: t.oldest_fetched ? `In progress · back to ${formatDay(t.oldest_fetched)}` : 'In progress',
        tone: 'font-semibold text-ink-text',
      }
    default:
      return { text: 'Waiting', tone: 'text-fg-muted' }
  }
}

export function HistoryImportCard() {
  const client = useQueryClient()
  const progress = useQuery({
    queryKey: ['history-import'],
    queryFn: fetchHistoryImport,
    refetchInterval: (q) => (q.state.data?.running ? 2000 : false),
  })
  const start = useMutation({
    mutationFn: startHistoryImport,
    onSuccess: () => client.invalidateQueries({ queryKey: ['history-import'] }),
  })

  const data = progress.data
  const running = !!data?.running || start.isPending
  // Only types with older data to fetch are worth listing; the rest had
  // nothing before what the normal sync already holds.
  const listed = (data?.types ?? []).filter((t) => t.earliest_available)
  const skipped = (data?.types ?? []).length - listed.length
  const failed = listed.filter((t) => t.status === 'failed')
  const status = running ? 'running' : (data?.status ?? 'idle')

  let pill = null
  if (status === 'running') pill = <StatusPill status="info">Importing…</StatusPill>
  else if (status === 'failed') pill = <StatusPill status="warn" icon="alert">Import incomplete</StatusPill>
  else if (status === 'done') pill = <StatusPill status="good">Import done</StatusPill>

  const label = running ? 'Importing…' : status === 'failed' ? 'Resume import' : 'Import full history'

  return (
    <Card as="section" aria-labelledby="settings-history-import">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="settings-history-import" className="font-heading text-[1.375rem] leading-tight font-bold">
          History import
        </h2>
        {pill}
      </div>

      <div className="flex flex-wrap items-end justify-between gap-4">
        <p className="m-0 max-w-[52ch] text-[0.9375rem] text-fg">
          The regular sync only reaches back about 90 days. This one-time import fetches everything older that Google
          still returns, working backwards in small chunks. It stays on this computer, can take several minutes, and can
          be resumed if it is interrupted.
        </p>
        {status !== 'done' && (
          <WhyDisabled reason={running && 'An import is already running.'} align="end" dim={false}>
            <Button type="button" onClick={() => start.mutate()}>
              {label}
            </Button>
          </WhyDisabled>
        )}
      </div>

      <p aria-live="polite" className="m-0 mt-2 text-sm font-semibold text-warn-text empty:hidden">
        {start.isError ? (start.error as Error).message : progress.isError ? 'Could not read import progress.' : null}
      </p>

      {status === 'done' && (
        <p className="m-0 mt-3 text-sm text-fg-muted">
          All older history is stored. Your trends and baselines now include it.
        </p>
      )}
      {status === 'failed' && failed.length > 0 && (
        <p className="m-0 mt-3 text-sm text-fg-muted">
          {plural(failed.length, 'type')} did not finish. Resuming continues from where each one stopped.
        </p>
      )}

      {listed.length > 0 && status !== 'idle' && (
        <div className="mt-5 border-t border-border pt-4">
          <div className="mb-1 text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">
            By data type · {plural(listed.length, 'type')}
          </div>
          <ul className="m-0 list-none p-0 sm:columns-2 sm:gap-8">
            {listed.map((t) => {
              const { text, tone } = rowText(t)
              return (
                <li
                  key={t.data_type}
                  className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-b border-border py-2.5 last:border-0"
                >
                  <span className="font-medium">{dataTypeLabel(t.data_type)}</span>
                  <span className={`text-sm ${tone}`}>{text}</span>
                </li>
              )
            })}
          </ul>
          {skipped > 0 && (
            <p className="m-0 mt-2 text-sm text-fg-muted">
              {plural(skipped, 'other type')} had nothing older than what you already have.
            </p>
          )}
        </div>
      )}

      <TakeoutImportSection />
    </Card>
  )
}
