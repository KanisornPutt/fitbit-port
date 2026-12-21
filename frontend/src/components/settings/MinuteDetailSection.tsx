/* "Free up minute detail older than N years" (R8-07b). Nothing is removed automatically: every
   removal is one run the user starts and confirms. The server makes a kept-forever backup,
   saves each old day's derived numbers, removes older minute rows and compacts the file.
   Rendered inside BackupCard. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button, WhyDisabled } from '../ui'
import { formatBytes } from './BackupCard'
import { Modal } from './Modal'
import { ZoneRow } from './Zones'
import { useAppInfo } from '../../lib/appInfo'
import { PickerUnavailableError, pickPath } from './BackupFolderRow'

export type MinuteDetailChoice = { years: number; cutoff: string; rows: number; approx_bytes_freed: number }
export type KeptBackup = { name: string; path: string; bytes: number; created_at: string }
export type RestorableBackup = KeptBackup & { folder: string }
export type MinuteDetail = {
  cutoff_applied: string | null
  minute_detail_since: string | null
  db_bytes: number
  approximate: boolean
  choices: MinuteDetailChoice[]
  kept_backups: KeptBackup[]
  restorable_backups?: RestorableBackup[]
  backup_dir: string
}
export type FreeResult = {
  removed: Record<string, number>
  nothing_to_free: boolean
  cutoff?: string
  backup?: string
  bytes_before?: number
  bytes_after?: number
  vacuumed?: boolean
  committed?: boolean
}

async function readError(res: Response, fallback: string): Promise<Error> {
  let detail = ''
  try {
    detail = (await res.json()).detail ?? ''
  } catch {
    /* not JSON */
  }
  return new Error(detail || `${fallback} (${res.status})`)
}

export async function fetchMinuteDetail(): Promise<MinuteDetail> {
  const res = await fetch('/api/backup/minute-detail')
  if (!res.ok) throw new Error(`Couldn't read the minute-detail info (${res.status})`)
  return res.json()
}

export async function freeMinuteDetail(years: number): Promise<FreeResult> {
  const res = await fetch('/api/backup/minute-detail/free', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ years }),
  })
  if (!res.ok) throw await readError(res, 'Freeing space failed')
  return res.json()
}

export type BringBackResult = {
  added: Record<string, number>
  nothing_to_bring_back: boolean
  new_cutoff?: string | null
  /** The backup carries no account (made before accounts were checked): merged anyway, with this note. */
  warning?: string | null
  backup?: string
  bytes_before?: number
  bytes_after?: number
}

export async function bringBackMinuteDetail(path: string): Promise<BringBackResult> {
  const res = await fetch('/api/backup/minute-detail/bring-back', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path }),
  })
  if (!res.ok) throw await readError(res, 'Bringing minute detail back failed')
  return res.json()
}

const TABLE_NAMES: Record<string, string> = {
  steps_intervals: 'Steps',
  heart_rate_minutes: 'Heart rate',
  azm_intervals: 'Active zone minutes',
  distance_intervals: 'Distance',
  active_energy_intervals: 'Active energy',
}

export async function revealBackupFolder(): Promise<void> {
  const res = await fetch('/api/backup/reveal', { method: 'POST' })
  if (!res.ok) throw await readError(res, "Couldn't open the folder")
}

const parseDay = (iso: string) => new Date(`${iso}T00:00:00`)
const fmtDay = (iso: string) => parseDay(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
const fmtMonth = (iso: string) => parseDay(iso).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
const yearsLabel = (n: number) => (n === 1 ? '1 year' : `${n} years`)

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href]'

function Spinner() {
  return (
    <span
      aria-hidden="true"
      className="inline-block size-5 shrink-0 animate-spin rounded-full border-2 border-main-text border-t-transparent motion-reduce:animate-none"
    />
  )
}

function BringBackDialog({
  path,
  running,
  error,
  onCancel,
  onConfirm,
}: {
  path: string
  running: boolean
  error: string | null
  onCancel: () => void
  onConfirm: () => void
}) {
  const cancelRef = useRef<HTMLButtonElement>(null)
  return (
    <Modal title="Bring minute detail back?" onClose={onCancel} busy={running} initialFocusRef={cancelRef}>
      <p className="m-0 mt-3 text-fg-muted">
        Copy the minute detail from this backup back into your data. Nothing else changes: journal, goals and notes added since
        stay as they are.
      </p>
      <code className="mt-3 block rounded-lg bg-surface-2 px-2.5 py-1.5 text-[0.78rem] font-medium break-all">{path}</code>
      <p className="m-0 mt-3 text-sm text-fg-muted">A normal backup is made first. The file you pick is not changed or deleted.</p>
      {running && (
        <p role="status" className="m-0 mt-3 flex items-center gap-3 text-sm font-semibold">
          <Spinner />
          Unpacking, checking and merging… keep this page open.
        </p>
      )}
      {error && (
        <p role="alert" className="m-0 mt-3 rounded-xl bg-attention-bg px-3.5 py-2.5 text-sm font-semibold text-attention-text">
          {error}
        </p>
      )}
      <div className="mt-4 flex flex-wrap-reverse justify-end gap-2">
        <button
          ref={cancelRef}
          type="button"
          disabled={running}
          onClick={onCancel}
          className="min-h-11 rounded-full px-[18px] font-semibold text-fg-muted hover:text-fg disabled:opacity-45"
        >
          Cancel
        </button>
        <Button type="button" disabled={running} onClick={onConfirm} className="min-h-11 py-0">
          Bring back
        </Button>
      </div>
    </Modal>
  )
}

function BringBackSection({ backups, freed, onDone }: { backups: RestorableBackup[]; freed: boolean; onDone: () => void }) {
  const { isServer } = useAppInfo()
  const [target, setTarget] = useState<string | null>(null)
  const [manual, setManual] = useState(false)
  const [typed, setTyped] = useState('')
  const bring = useMutation({ mutationFn: bringBackMinuteDetail, onSuccess: onDone })
  const pick = useMutation({
    mutationFn: () => pickPath('/api/backup/minute-detail/pick-file'),
    onSuccess: (r) => {
      if (r.path) {
        bring.reset()
        setTarget(r.path)
      }
    },
    onError: (e) => {
      if (e instanceof PickerUnavailableError) setManual(true)
    },
  })
  const result = bring.data
  const added = result && !result.nothing_to_bring_back ? result : null
  const close = () => {
    setTarget(null)
    bring.reset()
  }
  // The dialog closes once the run succeeded; the banner takes over.
  const showDialog = target !== null && !bring.isSuccess

  return (
    <div className="mt-5 border-t border-rule pt-4" aria-labelledby="settings-bring-back">
      <h4 id="settings-bring-back" className="m-0 font-heading text-base font-bold">
        Bring minute detail back
      </h4>
      <p className="m-0 mt-1 text-sm text-fg-muted">
        Put per-minute detail you freed earlier back from a backup. Only the old minute detail is copied: everything else stays as
        it is.
      </p>
      {!freed ? null : backups.length > 0 ? (
        <ul className="m-0 mt-2 list-none p-0">
          {backups.map((b) => (
            <li key={b.path} className="flex flex-wrap items-center justify-between gap-2 border-b border-rule py-2 text-sm last:border-b-0">
              <span className="min-w-0">
                <span className="block font-semibold break-all">{b.name}</span>
                <span className="text-fg-muted">
                  {formatBytes(b.bytes)} · {new Date(b.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                </span>
              </span>
              <button
                type="button"
                onClick={() => {
                  bring.reset()
                  setTarget(b.path)
                }}
                className="min-h-11 rounded-full border-[1.5px] border-rule-strong px-[18px] font-semibold text-fg hover:bg-surface-2"
              >
                Bring back
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-0 mt-2 text-sm text-fg-muted">No kept-forever backups found in the backup folder.</p>
      )}
      {!isServer && (
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {/* Not freed yet: WhyDisabled keeps the button hoverable and focusable for its tooltip. */}
        <WhyDisabled
          reason={!freed && "Nothing to bring back yet: you haven't freed any minute detail. This works after you free some."}
        >
          <button
            type="button"
            disabled={pick.isPending}
            onClick={() => pick.mutate()}
            className="min-h-11 rounded-full border-[1.5px] border-rule-strong px-[18px] font-semibold text-fg hover:bg-surface-2 disabled:opacity-45 aria-disabled:hover:bg-transparent"
          >
            Choose a backup file…
          </button>
        </WhyDisabled>
      </div>
      )}
      {(manual || isServer) && (
        <form
          className="mt-2 flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (typed.trim()) {
              bring.reset()
              setTarget(typed.trim())
            }
          }}
        >
          <label className="text-sm font-semibold" htmlFor="bring-back-path">
            Backup file path
          </label>
          <input
            id="bring-back-path"
            type="text"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder="/mnt/usb/fitbit-before-freeing-….db.gz"
            className="min-h-11 min-w-0 flex-1 rounded-full border border-rule-strong bg-surface px-4 text-fg"
          />
          <WhyDisabled reason={!typed.trim() && 'Type the path of a backup file first.'} align="end" dim={false}>
            <Button type="submit" className="min-h-11 py-0 text-sm">
              Continue
            </Button>
          </WhyDisabled>
        </form>
      )}
      {pick.isError && !(pick.error instanceof PickerUnavailableError) && (
        <p role="alert" className="m-0 mt-2 text-sm font-semibold text-warn-text">
          {pick.error.message}
        </p>
      )}
      {showDialog && (
        <BringBackDialog
          path={target}
          running={bring.isPending}
          error={bring.isError ? bring.error.message : null}
          onCancel={close}
          onConfirm={() => bring.mutate(target)}
        />
      )}
      {result?.nothing_to_bring_back && (
        <p role="status" className="m-0 mt-3 text-sm font-semibold text-fg-muted">
          Nothing to bring back: no minute detail has been freed, so nothing changed.
        </p>
      )}
      {added && (
        <div role="status" className="mt-3 rounded-xl bg-good-bg px-3.5 py-2.5 text-sm font-semibold text-good-text">
          Done: minute detail is back. Database {formatBytes(added.bytes_before ?? 0)} → {formatBytes(added.bytes_after ?? 0)}.
          <ul className="m-0 mt-1 list-disc pl-[18px] font-medium">
            {Object.entries(added.added).map(([table, n]) => (
              <li key={table}>
                {TABLE_NAMES[table] ?? table}: {n.toLocaleString('en-US')} {n === 1 ? 'row' : 'rows'}
              </li>
            ))}
          </ul>
          {added.backup && <span className="mt-1 block font-medium">A safety backup was made first: {added.backup}</span>}
          {added.warning && <span className="mt-1 block font-medium">{added.warning}</span>}
        </div>
      )}
    </div>
  )
}

function ConfirmDialog({
  cutoff,
  bytes,
  backupDir,
  running,
  error,
  onCancel,
  onConfirm,
}: {
  cutoff: string
  bytes: number
  backupDir: string
  running: boolean
  error: string | null
  onCancel: () => void
  onConfirm: () => void
}) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const [ack, setAck] = useState(false)

  useEffect(() => {
    cancelRef.current?.focus()
  }, [])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && !running) {
      e.stopPropagation()
      return onCancel()
    }
    if (e.key !== 'Tab') return
    const items = [...(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])]
    if (!items.length) return e.preventDefault()
    const first = items[0]
    const last = items[items.length - 1]
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  // Portal: the Settings card is a CSS container, which would trap `position: fixed` (see Modal.tsx).
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[color-mix(in_srgb,#000_50%,transparent)] p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !running) onCancel()
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={onKeyDown}
        className="max-h-[calc(100vh-2rem)] w-full max-w-[520px] overflow-auto rounded-[20px] border border-rule bg-surface p-[18px] shadow-xl sm:p-[22px]"
      >
        {running ? (
          <div role="status">
            <h2 id={titleId} className="m-0 font-heading text-[1.3125rem] leading-tight font-extrabold">
              Freeing up space…
            </h2>
            <p className="m-0 mt-3 flex items-center gap-3 text-fg">
              <Spinner />
              Backing up, saving daily numbers, removing old detail, compacting…
            </p>
            <p className="m-0 mt-2 text-sm text-fg-muted">Keep this page open. It can take a minute or two.</p>
          </div>
        ) : (
          <>
            <h2 id={titleId} className="m-0 font-heading text-[1.3125rem] leading-tight font-extrabold">
              Remove minute-level detail from before {fmtDay(cutoff)}?
            </h2>
            <p className="m-0 mt-2 mb-3.5 text-fg-muted">
              This frees about {formatBytes(bytes)}. Days before {fmtDay(cutoff)} will keep their daily numbers and charts, but you
              won't be able to zoom into single minutes on them any more.
            </p>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <div className="rounded-xl bg-attention-bg px-3 py-2.5 text-sm">
                <h3 className="m-0 font-heading text-sm font-bold text-attention-text">Removed</h3>
                <ul className="m-0 mt-1 list-disc pl-[18px]">
                  <li>Per-minute steps</li>
                  <li>Per-minute heart rate</li>
                  <li>Per-minute distance, energy, zone minutes</li>
                </ul>
              </div>
              <div className="rounded-xl bg-good-bg px-3 py-2.5 text-sm">
                <h3 className="m-0 font-heading text-sm font-bold text-good-text">Kept</h3>
                <ul className="m-0 mt-1 list-disc pl-[18px]">
                  <li>Daily totals and sitting time</li>
                  <li>Sleep and stages, vitals, workouts</li>
                  <li>Journal, goals, coach notes</li>
                </ul>
              </div>
            </div>
            <div className="mt-3.5 rounded-xl border border-rule p-3 text-sm">
              <p className="m-0">
                <span className="rounded-full bg-warn-bg px-2 py-0.5 text-xs font-bold text-warn-text">Backup first</span> A full copy
                of the database is made before anything is removed. If it fails, nothing is removed.
              </p>
              <p className="m-0 mt-1.5">
                It's <strong>kept forever</strong> (the nightly clean-up never deletes it) in the backup folder:
              </p>
              <code className="mt-1.5 block rounded-lg bg-surface-2 px-2.5 py-1.5 text-[0.78rem] font-medium break-all">
                {backupDir}
              </code>
              <p className="m-0 mt-1.5 text-fg-muted">
                To be extra safe, copy it to another drive, such as a USB stick. Not cloud storage: it also holds your encrypted
                Google sign-in.
              </p>
            </div>
            <label className="mt-4 flex min-h-11 cursor-pointer items-start gap-2.5 text-sm">
              <input
                type="checkbox"
                checked={ack}
                onChange={(e) => setAck(e.target.checked)}
                className="mt-0.5 size-5 shrink-0 accent-attention"
              />
              <span>I understand this can't be undone, except by restoring that backup.</span>
            </label>
            {error && (
              <p role="alert" className="m-0 mt-2 rounded-xl bg-attention-bg px-3.5 py-2.5 text-sm font-semibold text-attention-text">
                {error}
              </p>
            )}
            <div className="mt-4 flex flex-wrap-reverse justify-end gap-2">
              <button
                ref={cancelRef}
                type="button"
                onClick={onCancel}
                className="min-h-11 rounded-full px-[18px] font-semibold text-fg-muted hover:text-fg"
              >
                Cancel
              </button>
              <WhyDisabled reason={!ack && 'Tick "I understand…" first.'} align="end">
                <button
                  type="button"
                  onClick={onConfirm}
                  className="min-h-11 rounded-full bg-attention px-[18px] font-semibold text-surface"
                >
                  Back up and remove
                </button>
              </WhyDisabled>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}

export function MinuteDetailSection() {
  const { isServer } = useAppInfo()
  const client = useQueryClient()
  const detail = useQuery({ queryKey: ['minute-detail'], queryFn: fetchMinuteDetail })
  const [years, setYears] = useState(1)
  const [open, setOpen] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  const pathRef = useRef<HTMLElement>(null)
  const [copied, setCopied] = useState(false)

  const free = useMutation({
    mutationFn: freeMinuteDetail,
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ['minute-detail'] })
      client.invalidateQueries({ queryKey: ['backup-status'] })
    },
  })
  const reveal = useMutation({ mutationFn: revealBackupFolder })
  const refreshAfterBringBack = () => {
    client.invalidateQueries({ queryKey: ['minute-detail'] })
    client.invalidateQueries({ queryKey: ['backup-status'] })
  }

  const close = () => {
    setOpen(false)
    free.reset() // a stale error must not greet the next attempt
    queueMicrotask(() => opener.current?.focus())
  }

  // The dialog closes itself once the run succeeded; the banner takes over.
  useEffect(() => {
    if (free.isSuccess && open) setOpen(false)
  }, [free.isSuccess, open])

  const data = detail.data
  if (!data) return null

  const choice = data.choices.find((c) => c.years === years)
  const nothing = !choice || choice.rows === 0 || (!!data.cutoff_applied && choice.cutoff <= data.cutoff_applied)
  const result = free.data
  const done = result && !result.nothing_to_free ? result : null
  const kept = data.kept_backups

  const copyPath = async (path: string) => {
    try {
      await navigator.clipboard.writeText(path)
      setCopied(true)
    } catch {
      const el = pathRef.current
      if (el) {
        const range = document.createRange()
        range.selectNodeContents(el)
        const sel = window.getSelection()
        sel?.removeAllRanges()
        sel?.addRange(range)
      }
    }
  }

  return (
    <ZoneRow
      className="mt-5 border-t border-rule pt-4"
      left={
        <>
          <h3 id="settings-minute-detail" className="m-0 font-heading text-lg font-bold">
            Minute-level detail
          </h3>
          <p className="m-0 mt-1 text-sm text-fg-muted">
            Per-minute steps, heart rate, distance and energy make up almost all of the database. Daily summaries, sleep, vitals,
            workouts, journal and goals are never removed.
          </p>
        </>
      }
      right={
        <>
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
            <div>
              <span className="text-fg-muted">Database size</span>
              <b className="block font-heading text-xl">{formatBytes(data.db_bytes)}</b>
            </div>
            <div>
              <span className="text-fg-muted">Minute detail since</span>
              <b className="block font-heading text-xl">{data.minute_detail_since ? fmtMonth(data.minute_detail_since) : 'none stored'}</b>
            </div>
          </div>

          <label className="mt-3.5 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm font-semibold">
            Free up minute detail older than
            <select
              value={years}
              onChange={(e) => {
                setYears(Number(e.target.value))
                free.reset()
                setCopied(false)
              }}
              className="min-h-11 rounded-full border border-rule-strong bg-surface px-4 text-fg"
            >
              {data.choices.map((c) => (
                <option key={c.years} value={c.years}>
                  {yearsLabel(c.years)}
                </option>
              ))}
            </select>
          </label>

          <div className="relative mt-3 flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-surface-2 p-3.5">
            {nothing || !choice ? (
              <>
                <p className="m-0 text-fg-muted">Nothing older than {yearsLabel(years)} yet, so there's nothing to free.</p>
                <WhyDisabled reason={`Nothing older than ${yearsLabel(years)} yet, so there's nothing to free.`} wrapperClassName="inline-flex">
                  <button
                    type="button"
                    className="min-h-11 rounded-full border-[1.5px] border-attention px-[18px] font-semibold text-attention-text"
                  >
                    Free up space…
                  </button>
                </WhyDisabled>
              </>
            ) : (
              <>
                <p className="m-0">
                  <strong>About {formatBytes(choice.approx_bytes_freed)}</strong> of minute detail is from before {fmtDay(choice.cutoff)}.
                </p>
                <button
                  ref={opener}
                  type="button"
                  onClick={() => {
                    free.reset()
                    setCopied(false)
                    setOpen(true)
                  }}
                  className="min-h-11 rounded-full border-[1.5px] border-attention px-[18px] font-semibold text-attention-text hover:bg-attention-bg"
                >
                  Free up {formatBytes(choice.approx_bytes_freed)}…
                </button>
              </>
            )}
          </div>

          {open && choice && (
            <ConfirmDialog
              cutoff={choice.cutoff}
              bytes={choice.approx_bytes_freed}
              backupDir={data.backup_dir}
              running={free.isPending}
              error={free.isError ? free.error.message : null}
              onCancel={close}
              onConfirm={() => free.mutate(years)}
            />
          )}

          {result?.nothing_to_free && (
            <p role="status" className="m-0 mt-3 text-sm font-semibold text-fg-muted">
              Nothing was old enough to free, so no backup was made and nothing changed.
            </p>
          )}
          {done && (
            <div role="status" className="mt-3 rounded-xl bg-good-bg px-3.5 py-2.5 text-sm font-semibold text-good-text">
              Done: {formatBytes(done.bytes_before ?? 0)} → {formatBytes(done.bytes_after ?? 0)}.
              {done.vacuumed === false && (
                <span className="block font-medium">
                  The old detail is removed, but the file couldn't be compacted just now, so it hasn't shrunk yet.
                </span>
              )}
              <span className="mt-1 block font-medium">The removed detail is in a backup that's kept forever:</span>
              <code ref={pathRef} className="mt-1.5 block rounded-lg bg-surface-2 px-2.5 py-1.5 text-[0.78rem] font-medium break-all text-fg">
                {done.backup}
              </code>
              <span className="mt-2 flex flex-wrap items-center gap-2">
                {!isServer && (
                  <Button type="button" onClick={() => reveal.mutate()} disabled={reveal.isPending} className="min-h-11 py-0 text-sm">
                    Show in folder
                  </Button>
                )}
                <button
                  type="button"
                  onClick={() => done.backup && copyPath(done.backup)}
                  className="min-h-11 rounded-full px-3.5 text-sm font-semibold text-fg-muted hover:text-fg"
                >
                  {copied ? 'Copied' : 'Copy path'}
                </button>
              </span>
              {reveal.isError && (
                <span role="alert" className="mt-1 block font-medium text-warn-text">
                  {reveal.error.message}
                </span>
              )}
            </div>
          )}

          <p className="m-0 mt-3 text-sm text-fg-muted">
            <strong>Nothing is ever removed automatically.</strong> Minute detail only goes when you press the button above and confirm.
            As time passes, more becomes old enough to free: come back here whenever you want.
          </p>
          <BringBackSection backups={data.restorable_backups ?? []} freed={!!data.cutoff_applied} onDone={refreshAfterBringBack} />
          {(data.cutoff_applied || kept.length > 0) && (
            <p className="m-0 mt-2 text-sm text-fg-muted">
              {data.cutoff_applied && <>Last freed: minute detail before {fmtDay(data.cutoff_applied)}. </>}
              {kept.length > 0 && (
                <>
                  Kept-forever backups: {kept.length} ({formatBytes(kept.reduce((n, k) => n + k.bytes, 0))}) in{' '}
                  <code className="break-all">{data.backup_dir}</code>.
                </>
              )}
            </p>
          )}
        </>
      }
    />
  )
}
