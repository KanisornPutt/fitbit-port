/* "Backup folder" row of the Backups card (R8-08): the current folder, Change… (native picker,
   or a typed path), Show in folder, Reset to default, and the dialog that asks whether to move
   the existing backups. Closing that dialog without choosing changes nothing. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useAppInfo } from '../../lib/appInfo'
import { plural } from '../../lib/format'
import { Button, WhyDisabled } from '../ui'
import { formatBytes, type BackupStatus } from './BackupCard'
import { Modal } from './Modal'
import { ZoneRow } from './Zones'
import { revealBackupFolder } from './MinuteDetailSection'

export type FolderInfo = {
  path: string
  default_path: string
  status: 'default' | 'chosen' | 'chosen_missing'
  is_default: boolean
  chosen_path: string | null
  older_backups: { dir: string; count: number; bytes: number } | null
}
export type FolderCheck = {
  ok: boolean
  path?: string
  warning?: string
  error?: string
  existing_backups?: { count: number; bytes: number }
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

/** Thrown by the picker when this machine has none (the UI then shows a text field). */
export class PickerUnavailableError extends Error {}

export async function fetchFolderInfo(): Promise<FolderInfo> {
  const res = await fetch('/api/backup/folder')
  if (!res.ok) throw new Error(`Couldn't read the backup folder (${res.status})`)
  return res.json()
}

export async function pickPath(url: string): Promise<{ path?: string; cancelled?: boolean }> {
  const res = await fetch(url, { method: 'POST' })
  if (res.status === 501) throw new PickerUnavailableError((await readError(res, 'No picker')).message)
  if (!res.ok) throw await readError(res, "Couldn't open the picker")
  return res.json()
}

async function postJson<T>(url: string, body: unknown, fallback: string): Promise<T> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!res.ok) throw await readError(res, fallback)
  return res.json()
}

export const checkFolder = (path: string) => postJson<FolderCheck>('/api/backup/folder/check', { path }, "Couldn't check that folder")

export type Target = { path: string; reset: boolean }
export const applyFolder = ({ target, move }: { target: Target; move: boolean }) =>
  target.reset
    ? postJson('/api/backup/folder/reset', { move }, "Couldn't change the folder")
    : postJson('/api/backup/folder/apply', { path: target.path, move }, "Couldn't change the folder")

export function MoveDialog({
  count,
  bytes,
  busy,
  error,
  onChoose,
  onClose,
}: {
  count: number
  bytes: number
  busy: boolean
  error: string | null
  onChoose: (move: boolean) => void
  onClose: () => void
}) {
  const btn =
    'min-h-11 rounded-full border-[1.5px] border-rule-strong px-[18px] font-semibold text-fg hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-45'
  return (
    <Modal
      title={`Move your ${plural(count, 'existing backup')} (${formatBytes(bytes)}) to the new folder?`}
      onClose={onClose}
      busy={busy}
    >
      <p className="m-0 mt-3 text-fg-muted">
        Moving copies each backup to the new folder, checks it, then deletes the original. Backups you keep forever move too.
      </p>
      <p className="m-0 mt-2 text-fg-muted">
        If you leave them, they stay safely in the old folder, but they're no longer shown in the list and won't be cleaned up.
      </p>
      {busy && (
        <p role="status" className="m-0 mt-3 text-sm font-semibold">
          Working… keep this page open.
        </p>
      )}
      {error && (
        <p role="alert" className="m-0 mt-3 rounded-xl bg-attention-bg px-3.5 py-2.5 text-sm font-semibold text-attention-text">
          {error}
        </p>
      )}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button type="button" disabled={busy} onClick={() => onChoose(true)} className={btn}>
          Move them
        </button>
        <button type="button" disabled={busy} onClick={() => onChoose(false)} className={btn}>
          Leave them where they are
        </button>
      </div>
    </Modal>
  )
}

export function BackupFolderRow({ status }: { status: BackupStatus }) {
  const client = useQueryClient()
  const { isServer } = useAppInfo()
  const info = useQuery({ queryKey: ['backup-folder'], queryFn: fetchFolderInfo })
  const [manual, setManual] = useState(false)
  const [typed, setTyped] = useState('')
  const [warning, setWarning] = useState<string | null>(null)
  const [checkError, setCheckError] = useState<string | null>(null)
  const [pending, setPending] = useState<{ target: Target; count: number; bytes: number } | null>(null)

  const refresh = () => {
    for (const key of ['backup-folder', 'backup-status', 'minute-detail']) client.invalidateQueries({ queryKey: [key] })
  }

  const apply = useMutation({
    mutationFn: applyFolder,
    onSuccess: () => {
      setPending(null)
      setManual(false)
      setTyped('')
      refresh()
    },
  })
  const check = useMutation({
    mutationFn: async ({ path, reset }: { path: string; reset: boolean }) => ({ result: await checkFolder(path), reset }),
    onSuccess: ({ result, reset }) => {
      if (!result.ok || !result.path) {
        setCheckError(result.error ?? "That folder can't be used.")
        return
      }
      setCheckError(null)
      setWarning(result.warning ?? null)
      const target = { path: result.path, reset }
      const existing = result.existing_backups
      if (existing && existing.count > 0) setPending({ target, count: existing.count, bytes: existing.bytes })
      else apply.mutate({ target, move: false })
    },
  })
  const pick = useMutation({
    mutationFn: () => pickPath('/api/backup/folder/pick'),
    onSuccess: (r) => {
      if (r.path) check.mutate({ path: r.path, reset: false })
    },
    onError: (e) => {
      if (e instanceof PickerUnavailableError) setManual(true)
    },
  })
  const reveal = useMutation({ mutationFn: revealBackupFolder })

  const folder = info.data
  const busy = pick.isPending || check.isPending || apply.isPending
  const closeDialog = () => {
    if (apply.isPending) return
    setPending(null)
    apply.reset()
  }
  const error = [pick, apply, reveal, check].find((m) => m.isError && !(m === pick && m.error instanceof PickerUnavailableError))
  const errorText = checkError ?? (error?.error as Error | null | undefined)?.message ?? null

  return (
    <ZoneRow
      className="mt-3"
      aria-labelledby="backup-folder-label"
      role="group"
      left={
        <>
          <div id="backup-folder-label" className="text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">
            Backup folder
          </div>
          <code className="mt-1 block break-all text-sm">{folder?.path ?? status.dir}</code>
          {folder?.status === 'chosen_missing' && (
            <p role="alert" className="m-0 mt-2 rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
              Your chosen folder {folder.chosen_path ? <code className="break-all">{folder.chosen_path}</code> : null} isn't available (drive
              unplugged?). Backups are going to the default folder until it's back.
            </p>
          )}
          {folder?.older_backups && (
            <p className="m-0 mt-2 text-sm text-fg-muted">
              {plural(folder.older_backups.count, 'older backup')} remain{folder.older_backups.count === 1 ? 's' : ''} in{' '}
              <code className="break-all">{folder.older_backups.dir}</code>
            </p>
          )}
        </>
      }
      right={
        isServer ? null : (
        <>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button type="button" onClick={() => pick.mutate()} disabled={busy} className="min-h-11 py-0 text-sm">
              Change…
            </Button>
            <Button type="button" onClick={() => reveal.mutate()} disabled={reveal.isPending} className="min-h-11 py-0 text-sm">
              Show in folder
            </Button>
            {folder && !folder.is_default && (
              <button
                type="button"
                disabled={busy}
                onClick={() => check.mutate({ path: folder.default_path, reset: true })}
                className="min-h-11 rounded-full px-3.5 text-sm font-semibold text-fg-muted hover:text-fg disabled:opacity-45"
              >
                Reset to default
              </button>
            )}
          </div>
          {manual && (
            <form
              className="mt-2 flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                if (typed.trim()) check.mutate({ path: typed.trim(), reset: false })
              }}
            >
              <label className="text-sm font-semibold" htmlFor="backup-folder-path">
                Folder path
              </label>
              <input
                id="backup-folder-path"
                type="text"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder="/mnt/usb/fitbit-backups"
                className="min-h-11 min-w-0 flex-1 rounded-full border border-rule-strong bg-surface px-4 text-fg"
              />
              <WhyDisabled reason={!typed.trim() && 'Type a folder path first.'} align="end" dim={false}>
                <Button type="submit" disabled={busy} className="min-h-11 py-0 text-sm">
                  Check
                </Button>
              </WhyDisabled>
            </form>
          )}
          {warning && (
            <p role="status" className="m-0 mt-2 rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
              {warning}
            </p>
          )}
          {errorText && (
            <p role="alert" className="m-0 mt-2 text-sm font-semibold text-warn-text">
              {errorText}
            </p>
          )}
          {pending && (
            <MoveDialog
              count={pending.count}
              bytes={pending.bytes}
              busy={apply.isPending}
              error={apply.isError ? apply.error.message : null}
              onChoose={(move) => apply.mutate({ target: pending.target, move })}
              onClose={closeDialog}
            />
          )}
        </>
        )
      }
    />
  )
}
