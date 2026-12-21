/* Restore a backup (requirements-backup-restore.md RB-05): pick a backup (list or Choose file),
   Check, read the summary / refusal / warning, Restore, done message, then a page reload so every
   page reads the restored data. A safety backup of the current data is made by the server first. */

import { useMutation, useQuery } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { uploadFile, useAppInfo } from '../../lib/appInfo'
import { Button, WhyDisabled } from '../ui'
import { formatBytes } from './BackupCard'
import { PickerUnavailableError, pickPath } from './BackupFolderRow'
import { Modal } from './Modal'
import { formatStamp } from './settingsLogic'

type BackupItem = { name: string; path: string; bytes: number; created_at: string; kind: string | null }
type RefusalKind = 'takeout' | 'newer' | 'different_account' | 'other'
export type RestoreCheck = {
  ok: boolean
  refusal: string | null
  refusal_kind: RefusalKind | null
  warning: string | null
  name?: string
  taken_at?: string
  first_day?: string | null
  last_day?: string | null
  would_lose?: Record<string, number>
  health_data_after?: string | null
}
type RestoreResult = { restored: string; taken_at: string; backup: string; backup_path: string }

const KIND_LABEL: Record<string, string> = {
  nightly: 'Nightly',
  'before-freeing': 'Before freeing',
  'before-wipe': 'Before wipe',
  'before-restore': 'Before restore',
  'before-import': 'Before import',
}
const LOSS_LABEL: Record<string, [string, string]> = {
  journal: ['journal entry', 'journal entries'],
  goals: ['goal', 'goals'],
  coach_notes: ['coach note', 'coach notes'],
  page_notes: ['page note', 'page notes'],
  chat_conversations: ['chat conversation', 'chat conversations'],
}

async function readError(res: Response, fallback: string): Promise<Error> {
  let detail = ''
  try {
    detail = (await res.json()).detail ?? ''
  } catch {
    /* not JSON */
  }
  return new Error(typeof detail === 'string' && detail ? detail : `${fallback} (${res.status})`)
}

async function post<T>(url: string, body: unknown, fallback: string): Promise<T> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!res.ok) throw await readError(res, fallback)
  return res.json()
}

async function fetchRestorable(): Promise<{ backups: BackupItem[]; backup_dir: string }> {
  const res = await fetch('/api/backup/restorable')
  if (!res.ok) throw await readError(res, "Couldn't list the backups")
  return res.json()
}

export function lossLines(check: RestoreCheck): string[] {
  const out: string[] = []
  for (const [key, n] of Object.entries(check.would_lose ?? {})) {
    const label = LOSS_LABEL[key]
    if (n > 0 && label) out.push(`${n} ${n === 1 ? label[0] : label[1]}`)
  }
  if (check.health_data_after) {
    out.push(`health data after ${check.health_data_after} (the next sync fetches it again where Google still has it)`)
  }
  return out
}

export function RestoreDialog({
  onClose,
  onGoToWipe,
  reload = () => window.location.reload(),
}: {
  onClose: () => void
  onGoToWipe?: () => void
  reload?: () => void
}) {
  const { isServer } = useAppInfo()
  const list = useQuery({ queryKey: ['restorable-backups'], queryFn: fetchRestorable, gcTime: 0 })
  const [path, setPath] = useState<string | null>(null)
  const [manual, setManual] = useState(false)
  const [typed, setTyped] = useState('')
  const [accepted, setAccepted] = useState(false)
  const cancelRef = useRef<HTMLButtonElement>(null)

  const check = useMutation({ mutationFn: (p: string) => post<RestoreCheck>('/api/backup/restore/check', { path: p }, "Couldn't check that file") })
  const restore = useMutation({
    mutationFn: (p: { path: string; accept_warning: boolean }) => post<RestoreResult>('/api/backup/restore', p, 'The restore failed'),
  })
  const pick = useMutation({
    mutationFn: () => pickPath('/api/backup/restore/pick-file'),
    onSuccess: (r) => {
      if (r.path) choose(r.path)
    },
    onError: (e) => {
      if (e instanceof PickerUnavailableError) setManual(true)
    },
  })
  const upload = useMutation({
    mutationFn: (file: File) => uploadFile<{ path: string }>('/api/backup/restore/upload', file),
    onSuccess: (r) => {
      choose(r.path)
      check.mutate(r.path)
    },
  })
  const reveal = useMutation({ mutationFn: () => post('/api/backup/reveal', {}, "Couldn't open the folder") })

  const choose = (p: string) => {
    setPath(p)
    setAccepted(false)
    check.reset()
    restore.reset()
  }
  const running = check.isPending || restore.isPending || upload.isPending
  const result = check.data
  const done = restore.data
  const passed = !!result?.ok
  const needsTick = !!result?.warning
  const canRestore = passed && (!needsTick || accepted) && !running && !done

  const close = () => (done ? reload() : onClose())
  const error = pick.isError && !(pick.error instanceof PickerUnavailableError) ? pick.error.message : upload.error?.message ?? check.error?.message ?? restore.error?.message ?? null

  return (
    <Modal title="Restore a backup" onClose={close} busy={running} initialFocusRef={cancelRef}>
      {done ? (
        <>
          <p role="status" className="m-0 mt-3 rounded-xl bg-good-bg px-3.5 py-2.5 text-sm font-semibold text-good-text">
            Restored the backup from {formatStamp(done.taken_at)}. Safety backup: <span className="break-all">{done.backup}</span>
          </p>
          <div className="mt-4 flex flex-wrap-reverse justify-end gap-2">
            {!isServer && (
              <button
                type="button"
                onClick={() => reveal.mutate()}
                className="min-h-11 rounded-full px-[18px] font-semibold text-fg-muted hover:text-fg"
              >
                Show in folder
              </button>
            )}
            <Button type="button" onClick={reload} className="min-h-11 py-0">
              Reload the page
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="m-0 mt-3 text-fg-muted">
            This replaces <strong>all</strong> the data here with the backup. A safety backup of the current data is made first and kept
            forever, so you can undo it by restoring that one.
          </p>
          <fieldset disabled={running} className="m-0 mt-3 min-w-0 border-0 p-0">
            <legend className="font-heading text-base font-bold">Choose a backup</legend>
            {list.isLoading && <p className="m-0 text-sm text-fg-muted">Looking for backups…</p>}
            {list.isError && <p className="m-0 text-sm text-warn-text">Couldn't list the backups.</p>}
            {list.data && list.data.backups.length === 0 && <p className="m-0 text-sm text-fg-muted">No backups in the backup folder yet.</p>}
            <ul className="m-0 mt-1 max-h-56 list-none overflow-auto p-0">
              {list.data?.backups.map((b) => (
                <li key={b.path}>
                  <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
                    <input type="radio" name="restore-backup" checked={path === b.path} onChange={() => choose(b.path)} />
                    <span>
                      <span className="font-semibold">{KIND_LABEL[b.kind ?? ''] ?? 'Backup'}</span> · {formatStamp(b.created_at)} ·{' '}
                      {formatBytes(b.bytes)}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            {isServer ? (
              <div className="mt-2">
                <label htmlFor="restore-upload" className="block text-sm font-semibold">
                  Or upload a backup file (.db or .gz)
                </label>
                <input
                  id="restore-upload"
                  type="file"
                  accept=".db,.gz"
                  className="mt-1 block min-h-11 w-full text-sm"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) upload.mutate(file)
                    e.target.value = ''
                  }}
                />
              </div>
            ) : (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => pick.mutate()}
                className="min-h-11 rounded-full border border-rule-strong px-[18px] font-semibold hover:bg-surface-2"
              >
                Choose file…
              </button>
              {path && !list.data?.backups.some((b) => b.path === path) && <span className="min-w-0 break-all text-sm">{path}</span>}
            </div>
            )}
            {isServer && path && !list.data?.backups.some((b) => b.path === path) && (
              <p className="m-0 mt-1 min-w-0 text-sm break-all">{path}</p>
            )}
            {manual && !isServer && (
              <div className="mt-2">
                <label htmlFor="restore-path" className="block text-sm font-semibold">
                  File picker isn't available here. Type the path of the backup
                </label>
                <input
                  id="restore-path"
                  type="text"
                  value={typed}
                  spellCheck={false}
                  onChange={(e) => {
                    setTyped(e.target.value)
                    choose(e.target.value.trim())
                  }}
                  className="mt-1 min-h-11 w-full rounded-full border border-rule-strong bg-surface px-4 text-fg"
                />
              </div>
            )}
          </fieldset>

          {upload.isPending && <p role="status" className="m-0 mt-3 text-sm text-fg-muted">Uploading…</p>}
          {check.isPending && <p role="status" className="m-0 mt-3 text-sm text-fg-muted">Checking the backup…</p>}
          {result && !result.ok && (
            <div role="alert" className="mt-3 rounded-xl bg-attention-bg px-3.5 py-2.5 text-sm font-semibold text-attention-text">
              <p className="m-0">{result.refusal}</p>
              {result.refusal_kind === 'different_account' && onGoToWipe && (
                <button type="button" onClick={onGoToWipe} className="mt-2 min-h-11 rounded-full border-[1.5px] border-attention px-[18px] font-semibold">
                  Go to Wipe data
                </button>
              )}
            </div>
          )}
          {result?.ok && (
            <div className="mt-3 text-sm">
              <h3 className="m-0 font-heading text-base font-bold">This backup</h3>
              <p className="m-0 mt-1">
                Taken {result.taken_at ? formatStamp(result.taken_at) : ''}
                {result.first_day && result.last_day ? `, holds ${result.first_day} to ${result.last_day}` : ''}.
              </p>
              <h3 className="m-0 mt-3 font-heading text-base font-bold">What you'd lose</h3>
              {lossLines(result).length ? (
                <ul className="m-0 mt-1 list-disc pl-[18px]">
                  {lossLines(result).map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              ) : (
                <p className="m-0 mt-1">Nothing: the current data is already in this backup.</p>
              )}
              {result.warning && (
                <div className="mt-3 rounded-xl bg-warn-bg px-3.5 py-2.5 text-warn-text">
                  <p className="m-0 font-semibold">{result.warning}</p>
                  <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-2 font-semibold">
                    <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />I understand, restore it anyway
                  </label>
                </div>
              )}
            </div>
          )}
          {error && (
            <p role="alert" className="m-0 mt-3 rounded-xl bg-attention-bg px-3.5 py-2.5 text-sm font-semibold text-attention-text">
              {error}
            </p>
          )}
          {restore.isPending && <p role="status" className="m-0 mt-3 text-sm text-fg-muted">Making the safety backup and restoring…</p>}
          <div className="mt-4 flex flex-wrap-reverse justify-end gap-2">
            <button
              ref={cancelRef}
              type="button"
              disabled={running}
              onClick={onClose}
              className="min-h-11 rounded-full px-[18px] font-semibold text-fg-muted hover:text-fg disabled:opacity-45"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!path || running}
              onClick={() => path && check.mutate(path)}
              className="min-h-11 rounded-full border border-rule-strong px-[18px] font-semibold hover:bg-surface-2 disabled:opacity-45"
            >
              {check.isPending ? 'Checking…' : 'Check'}
            </button>
            <WhyDisabled
              reason={!canRestore && !running && (!passed ? 'Check a backup first.' : needsTick && !accepted ? 'Tick the box first.' : false)}
              align="end"
              dim={false}
            >
              <Button
                type="button"
                disabled={running}
                onClick={() => canRestore && path && restore.mutate({ path, accept_warning: accepted })}
                className="min-h-11 py-0"
              >
                {restore.isPending ? 'Restoring…' : 'Restore'}
              </Button>
            </WhyDisabled>
          </div>
        </>
      )}
    </Modal>
  )
}
