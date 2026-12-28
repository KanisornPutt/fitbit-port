/* Local database backups: when the last one ran, how big it is, a "Back up
   now" button and the folder they live in. Self-contained: its own fetchers,
   no props. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { plural } from '../../lib/format'
import { Button, Card, StatusPill } from '../ui'
import { BackupScheduleSection, type BackupSchedule, describeSchedule } from './BackupScheduleSection'
import { BackupFolderRow } from './BackupFolderRow'
import { RestoreDialog } from './RestoreDialog'
import { MinuteDetailSection } from './MinuteDetailSection'
import { CARD_CONTAINER, ZoneRow } from './Zones'
import { formatStamp, relativeTime } from './settingsLogic'

export type BackupStatus = {
  dir: string
  count: number
  last_backup_at: string | null
  last_size_bytes: number | null
  folder_status?: 'default' | 'chosen' | 'chosen_missing'
  chosen_path?: string | null
  schedule?: BackupSchedule
  stale?: boolean
  check_minutes?: number
  /** The copy another computer keeps of these backups; null when that is off. */
  other_computer?: { last_saved_at: string | null; stale: boolean } | null
}

export async function fetchBackupStatus(): Promise<BackupStatus> {
  const res = await fetch('/api/backup/status')
  if (!res.ok) throw new Error(`Backup status failed (${res.status})`)
  return res.json()
}

export async function runBackupNow(): Promise<BackupStatus> {
  const res = await fetch('/api/backup/now', { method: 'POST' })
  if (!res.ok) throw new Error(`Backup failed (${res.status})`)
  return res.json()
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

/** When another computer last saved a copy (R14-D02). Without one, a lost server loses its backups too. */
function OtherComputerCopy({ copy }: { copy: NonNullable<BackupStatus['other_computer']> }) {
  return (
    <div className="mt-4 border-t border-rule pt-4">
      <h3 className="m-0 text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">Copy on another computer</h3>
      {copy.last_saved_at ? (
        <p className="m-0 mt-1 text-sm text-fg-muted">
          Last saved {relativeTime(copy.last_saved_at)} · {formatStamp(copy.last_saved_at)}
        </p>
      ) : (
        <p className="m-0 mt-1 text-sm text-fg-muted">No copy saved yet. The other computer checks for a new backup every hour while it is on.</p>
      )}
      {copy.stale && (
        <p className="m-0 mt-1 text-sm font-semibold text-warn-text">
          No new copy for over 2 days. Turn that computer on and connect it to Tailscale.
        </p>
      )}
    </div>
  )
}

export function BackupCard({ onGoToWipe }: { onGoToWipe?: () => void } = {}) {
  const [restoreOpen, setRestoreOpen] = useState(false)
  const restoreOpener = useRef<HTMLButtonElement>(null)
  const client = useQueryClient()
  const status = useQuery({ queryKey: ['backup-status'], queryFn: fetchBackupStatus })
  const backup = useMutation({
    mutationFn: runBackupNow,
    onSuccess: (data) => client.setQueryData(['backup-status'], data),
  })
  const data = status.data

  let pill = null
  if (backup.isPending) pill = <StatusPill status="info">Backing up…</StatusPill>
  else if (backup.isError) pill = <StatusPill status="warn" icon="alert">Backup failed</StatusPill>
  else if (backup.isSuccess) pill = <StatusPill status="good">Backup done</StatusPill>
  else if (data && data.count === 0) pill = <StatusPill status="warn" icon="alert">No backups yet</StatusPill>
  else if (data?.stale) pill = <StatusPill status="warn" icon="alert">Backup overdue</StatusPill>
  else if (data?.other_computer?.stale) pill = <StatusPill status="warn" icon="alert">Copy overdue</StatusPill>
  const daysAgo = data?.stale && data.last_backup_at ? Math.max(2, Math.floor((Date.now() - new Date(data.last_backup_at).getTime()) / 86_400_000)) : null

  return (
    <Card as="section" id="sec-backups" aria-labelledby="settings-backup" className={CARD_CONTAINER}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="settings-backup" className="font-heading text-[1.375rem] leading-tight font-bold">
          Backups
        </h2>
        {pill}
      </div>

      <ZoneRow
        first
        className="flex flex-wrap items-end justify-between gap-4"
        left={
          <div>
            <div className="text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">Last backup</div>
            {status.isLoading && <div className="text-fg-muted">Checking backups…</div>}
            {status.isError && <div className="text-warn-text">Couldn't read backup status.</div>}
            {data?.last_backup_at ? (
              <>
                <div className="font-heading text-[1.75rem] leading-tight font-extrabold">{relativeTime(data.last_backup_at)}</div>
                <div className="text-sm text-fg-muted">
                  {formatStamp(data.last_backup_at)}
                  {data.last_size_bytes != null && ` · ${formatBytes(data.last_size_bytes)} compressed`}
                  {` · ${plural(data.count, 'backup')} kept`}
                </div>
              </>
            ) : (
              data && <div className="text-fg">No backup yet.</div>
            )}
          </div>
        }
        right={
          <Button type="button" onClick={() => backup.mutate()} disabled={backup.isPending}>
            {backup.isPending ? 'Backing up…' : 'Back up now'}
          </Button>
        }
        rightClassName="@[640px]:justify-items-start"
      />

      {daysAgo !== null && (
        <p className="m-0 mt-2 text-sm font-semibold text-warn-text">Your last backup was {plural(daysAgo, 'day')} ago.</p>
      )}
      <p className="m-0 mt-3 text-sm text-fg-muted">
        {data?.schedule
          ? describeSchedule(data.schedule)
          : 'A copy is saved automatically every day. The newest 14 are kept, plus one per month for 6 months.'}
      </p>
      {data?.schedule && <BackupScheduleSection schedule={data.schedule} checkMinutes={data.check_minutes} />}
      {data && <BackupFolderRow status={data} />}
      {data?.other_computer && <OtherComputerCopy copy={data.other_computer} />}
      {backup.isError && (
        <p role="alert" className="m-0 mt-2 text-sm font-semibold text-warn-text">
          {backup.error.message}
        </p>
      )}
      <div className="mt-4">
        <button
          ref={restoreOpener}
          type="button"
          onClick={() => setRestoreOpen(true)}
          className="min-h-11 rounded-full border border-rule-strong px-[18px] font-semibold hover:bg-surface-2"
        >
          Restore…
        </button>
        <span className="ml-3 text-sm text-fg-muted">Replace the current data with a backup.</span>
      </div>
      {restoreOpen && (
        <RestoreDialog
          onGoToWipe={
            onGoToWipe
              ? () => {
                  setRestoreOpen(false)
                  onGoToWipe()
                }
              : undefined
          }
          onClose={() => {
            setRestoreOpen(false)
            queueMicrotask(() => restoreOpener.current?.focus())
          }}
        />
      )}
      <MinuteDetailSection />
    </Card>
  )
}
