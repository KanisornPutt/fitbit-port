/* Logs (requirements-logging RL-05): where the app's log files are, how big they are, Show in
   folder, and one Delete all logs button. No folder setting and no options (D1, D3). */

import { useAppInfo } from '../../lib/appInfo'
import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { plural } from '../../lib/format'
import { Button, Card, StatusPill, WhyDisabled } from '../ui'
import { formatBytes } from './BackupCard'
import { Modal } from './Modal'
import { CARD_CONTAINER, ZoneRow } from './Zones'

export type LogsInfo = {
  path: string
  total_bytes: number
  files: { name: string; bytes: number; modified: string }[]
  can_reveal: boolean
  reveal_unavailable_reason: string | null
}

async function readError(res: Response, fallback: string): Promise<Error> {
  const body = await res.json().catch(() => ({}))
  return new Error(typeof body?.detail === 'string' ? body.detail : `${fallback} (${res.status})`)
}

export async function fetchLogs(): Promise<LogsInfo> {
  const res = await fetch('/api/logs')
  if (!res.ok) throw await readError(res, "Couldn't read the log folder")
  return res.json()
}

async function revealLogs(): Promise<void> {
  const res = await fetch('/api/logs/reveal', { method: 'POST' })
  if (!res.ok) throw await readError(res, "Couldn't open the folder")
}

async function deleteAllLogs(): Promise<LogsInfo> {
  const res = await fetch('/api/logs/delete-all', { method: 'POST' })
  if (!res.ok) throw await readError(res, "Couldn't delete the logs")
  return res.json()
}

export function describeLogSize(info: LogsInfo): string {
  if (info.total_bytes === 0) return 'No logs yet'
  return `${formatBytes(info.total_bytes)} in ${plural(info.files.length, 'file')}`
}

export function DeleteDialog({ running, error, onCancel, onConfirm }: { running: boolean; error: string | null; onCancel: () => void; onConfirm: () => void }) {
  const cancelRef = useRef<HTMLButtonElement>(null)
  return (
    <Modal title="Delete all log files?" onClose={onCancel} busy={running} initialFocusRef={cancelRef}>
      <p className="m-0 mt-3 text-fg-muted">This can't be undone. The app keeps logging from now on.</p>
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
          Delete all logs
        </Button>
      </div>
    </Modal>
  )
}

export function LogsCard() {
  const { isServer } = useAppInfo()
  const client = useQueryClient()
  const logs = useQuery({ queryKey: ['logs'], queryFn: fetchLogs })
  const [confirming, setConfirming] = useState(false)
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  const reveal = useMutation({ mutationFn: revealLogs })
  const del = useMutation({
    mutationFn: deleteAllLogs,
    onSuccess: (data) => {
      client.setQueryData(['logs'], data)
      setConfirming(false)
    },
  })
  const data = logs.data

  const copy = async () => {
    if (!data) return
    try {
      await navigator.clipboard.writeText(data.path)
      setCopyFailed(false)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopyFailed(true)
    }
  }

  const empty = !!data && data.total_bytes === 0
  const deleteReason = empty ? 'There are no logs to delete.' : null
  const revealReason = data && !data.can_reveal ? data.reveal_unavailable_reason ?? "Can't open a file manager here." : null
  const errorText = (reveal.isError ? reveal.error.message : null) ?? (copyFailed ? "Couldn't copy. Select the path and copy it yourself." : null)

  return (
    <Card as="section" id="sec-logs" aria-labelledby="settings-logs" className={CARD_CONTAINER}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="settings-logs" className="font-heading text-[1.375rem] leading-tight font-bold">
          Logs
        </h2>
        {del.isSuccess && <StatusPill status="good">Logs deleted</StatusPill>}
      </div>

      <ZoneRow
        first
        role="group"
        aria-labelledby="logs-folder-label"
        left={
          <>
            <div id="logs-folder-label" className="text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">
              Log folder
            </div>
            {logs.isLoading && <div className="text-fg-muted">Checking logs…</div>}
            {logs.isError && <div className="text-warn-text">Couldn't read the log folder.</div>}
            {data && (
              <>
                <code className="mt-1 block break-all text-sm">{data.path}</code>
                <p className="m-0 mt-1 text-sm text-fg-muted">{describeLogSize(data)}</p>
              </>
            )}
            <p className="m-0 mt-2 text-sm text-fg-muted">
              Useful when something goes wrong. Logs hold no health data, notes or chats. Old lines roll off by themselves, so they stay small.
            </p>
          </>
        }
        right={
          <>
            <div className="relative mt-2 flex flex-wrap items-center gap-2">
              <Button type="button" onClick={copy} disabled={!data} className="min-h-11 py-0 text-sm">
                {copied ? 'Copied' : 'Copy path'}
              </Button>
              {!isServer && (
                <WhyDisabled reason={revealReason} dim={false} wrapperClassName="inline-flex">
                  <Button type="button" onClick={() => reveal.mutate()} disabled={!data || reveal.isPending} className="min-h-11 py-0 text-sm">
                    Show in folder
                  </Button>
                </WhyDisabled>
              )}
              <WhyDisabled reason={deleteReason} dim={false} wrapperClassName="inline-flex">
                <Button
                  type="button"
                  onClick={() => {
                    del.reset()
                    setConfirming(true)
                  }}
                  disabled={!data}
                  className="min-h-11 py-0 text-sm"
                >
                  Delete all logs
                </Button>
              </WhyDisabled>
            </div>
            <span aria-live="polite" className="sr-only">
              {copied ? 'Path copied' : ''}
            </span>
            {errorText && (
              <p role="alert" className="m-0 mt-2 text-sm font-semibold text-warn-text">
                {errorText}
              </p>
            )}
          </>
        }
      />

      {confirming && (
        <DeleteDialog
          running={del.isPending}
          error={del.isError ? del.error.message : null}
          onCancel={() => setConfirming(false)}
          onConfirm={() => del.mutate()}
        />
      )}
    </Card>
  )
}
