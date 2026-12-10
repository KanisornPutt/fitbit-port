/* Sync status: when the last sync ran, what each data type did, and a
   "Sync now" button. Identical failures (e.g. every type failing on the same
   expired sign-in) collapse into one line with the full list behind a
   disclosure, instead of a wall of errors. */

import type { SyncStatus } from '../../lib/api'
import { formatNumber, plural } from '../../lib/format'
import { Button, Card, StatusPill, WhyDisabled } from '../ui'
import { CARD_CONTAINER, ZoneRow } from './Zones'
import { ServiceSwitch } from './ServiceSwitch'
import { dataTypeLabel, errorSummary, formatStamp, relativeTime, syncIsStale } from './settingsLogic'

type Row = NonNullable<SyncStatus['last_result']>[number]

function ResultRow({ r }: { r: Row }) {
  const ok = r.status === 'ok'
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-b border-border py-2.5 last:border-0">
      <span className="font-medium">{dataTypeLabel(r.data_type)}</span>
      <span className={`text-sm ${ok ? 'text-fg-muted' : 'font-semibold text-warn-text'}`}>
        {ok ? (r.count ? `${formatNumber(r.count)} new` : 'No new data') : errorSummary(r.error)}
      </span>
    </li>
  )
}

export function SyncCard({
  status,
  syncing,
  onSync,
  message,
  backendStopping = false,
  onBackendStopping = () => {},
}: {
  status?: SyncStatus
  syncing: boolean
  onSync: () => void
  message: string | null
  backendStopping?: boolean
  onBackendStopping?: () => void
}) {
  const results = status?.last_result ?? []
  const failed = results.filter((r) => r.status !== 'ok')
  const okRows = results.filter((r) => r.status === 'ok')
  const failSummaries = new Set(failed.map((r) => errorSummary(r.error)))
  const allSame = failed.length > 1 && failSummaries.size === 1

  const stale = syncIsStale(status?.last_finished_at)

  let pill = null
  if (syncing) pill = <StatusPill status="info">Syncing…</StatusPill>
  else if (status?.last_error || (results.length > 0 && failed.length === results.length))
    pill = <StatusPill status="warn" icon="alert">Last sync failed</StatusPill>
  else if (failed.length > 0) pill = <StatusPill status="warn" icon="alert">{failed.length} failed</StatusPill>
  else if (results.length > 0) pill = <StatusPill status="good">Up to date</StatusPill>

  return (
    <Card as="section" id="sec-sync" aria-labelledby="settings-sync" className={CARD_CONTAINER}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="settings-sync" className="font-heading text-[1.375rem] leading-tight font-bold">
          Sync
        </h2>
        {pill}
      </div>

      <ZoneRow
        first
        className="flex flex-wrap items-end justify-between gap-4"
        left={
          <div>
            <div className="text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">Last synced</div>
            {status?.last_finished_at ? (
              <>
                <div className={`font-heading text-[1.75rem] leading-tight font-extrabold ${stale ? 'text-warn-text' : ''}`}>
                  {relativeTime(status.last_finished_at)}
                </div>
                <div className="text-sm text-fg-muted">{formatStamp(status.last_finished_at)}</div>
                {stale && (
                  <p className="m-0 mt-1 max-w-[34ch] text-sm font-semibold text-warn-text">
                    Over 2 hours since the last sync. The background service keeps syncing while this page is closed
                    (see docs/guides/background-service.md).
                  </p>
                )}
              </>
            ) : (
              <div className="text-fg">No sync since the backend started.</div>
            )}
          </div>
        }
        right={
          <WhyDisabled reason={syncing && 'A sync is already running.'} align="end" dim={false}>
            <Button type="button" onClick={onSync}>
              {syncing ? 'Syncing…' : 'Sync now'}
            </Button>
          </WhyDisabled>
        }
        rightClassName="@[640px]:justify-items-start"
      />
      <p className="m-0 mt-3 text-sm text-fg-muted">The backend also syncs on its own every 30 minutes.</p>

      <ServiceSwitch stopping={backendStopping} onStopping={onBackendStopping} />

      <p aria-live="polite" className="m-0 mt-2 text-sm font-semibold text-warn-text empty:hidden">
        {message}
      </p>
      {status?.last_error && <p className="m-0 mt-2 text-sm font-semibold text-warn-text">{errorSummary(status.last_error)}</p>}

      {results.length > 0 && (
        <ZoneRow
          className="mt-5 border-t border-border pt-4"
          left={
            <div className="mb-1 text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">
              By data type · {plural(results.length, 'type')}
            </div>
          }
          right={
            <>
              {allSame && (
                <p className="m-0 py-2 text-[0.9375rem] text-fg">
                  <b className="font-semibold text-warn-text">
                    {failed.length === results.length ? `All ${plural(results.length, 'type')}` : plural(failed.length, 'type')} failed:
                  </b>{' '}
                  {[...failSummaries][0]}.
                </p>
              )}
              {!allSame && failed.length > 0 && (
                <ul className="m-0 list-none p-0 sm:columns-2 sm:gap-8">
                  {failed.map((r) => (
                    <ResultRow key={r.data_type} r={r} />
                  ))}
                </ul>
              )}
              {okRows.length > 0 && (
                <ul className="m-0 list-none p-0 sm:columns-2 sm:gap-8">
                  {okRows.map((r) => (
                    <ResultRow key={r.data_type} r={r} />
                  ))}
                </ul>
              )}
              {allSame && (
                <details className="mt-1">
                  <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-main-text">
                    Show each data type
                  </summary>
                  <ul className="m-0 list-none p-0 sm:columns-2 sm:gap-8">
                    {failed.map((r) => (
                      <ResultRow key={r.data_type} r={r} />
                    ))}
                  </ul>
                </details>
              )}
            </>
          }
        />
      )}
    </Card>
  )
}
