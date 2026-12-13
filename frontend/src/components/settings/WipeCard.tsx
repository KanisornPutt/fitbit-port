/* Wipe data (account switch D-06/D-07): the last Settings card, in a quiet "danger" style. A dialog
   lists what goes and what stays, and asks for the word WIPE. A backup is made first (backend). */

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { Button, Card, StatusPill, WhyDisabled } from '../ui'
import { Modal } from './Modal'
import { CARD_CONTAINER, ZoneRow } from './Zones'

export const WIPE_WORD = 'WIPE'

export type WipeResult = { backup: string; backup_path: string; vacuumed: boolean; revoked: boolean | null }

export async function wipeData(confirm: string): Promise<WipeResult> {
  const res = await fetch('/data/wipe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm }),
  })
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new Error(typeof body?.detail === 'string' ? body.detail : `Wiping failed (${res.status})`)
  }
  return res.json()
}

const GOES = [
  'All synced health data: sleep, heart rate, HRV, steps, workouts, vitals and the rest',
  'Goals, journal, coach notes, page notes and chat history',
  'Sync positions and History progress, so the next account is fetched from scratch',
  'Your health profile',
  'The Google sign-in (it is revoked) and the saved account',
]
const STAYS = ['Your preferences: theme, look-back, backup folder and schedule, coach settings', 'Backup files and log files']

export function WipeDialog({
  running,
  error,
  onCancel,
  onConfirm,
}: {
  running: boolean
  error: string | null
  onCancel: () => void
  onConfirm: () => void
}) {
  const cancelRef = useRef<HTMLButtonElement>(null)
  const [typed, setTyped] = useState('')
  const ready = typed === WIPE_WORD
  return (
    <Modal title="Wipe all data?" onClose={onCancel} busy={running} initialFocusRef={cancelRef}>
      <p className="m-0 mt-3 text-fg-muted">
        A backup is made first, named <code>fitbit-before-wipe-…</code>, and kept forever. If it fails, nothing is wiped.
      </p>
      <h3 className="m-0 mt-4 font-heading text-base font-bold">What goes</h3>
      <ul className="m-0 mt-1 list-disc pl-[18px] text-sm">
        {GOES.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
      <h3 className="m-0 mt-3 font-heading text-base font-bold">What stays</h3>
      <ul className="m-0 mt-1 list-disc pl-[18px] text-sm">
        {STAYS.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
      <label htmlFor="wipe-confirm" className="mt-4 block text-sm font-semibold">
        Type {WIPE_WORD} to confirm
      </label>
      <input
        id="wipe-confirm"
        type="text"
        value={typed}
        autoComplete="off"
        spellCheck={false}
        disabled={running}
        onChange={(e) => setTyped(e.target.value)}
        className="mt-1 min-h-11 w-full rounded-full border border-rule-strong bg-surface px-4 text-fg"
      />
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
        <WhyDisabled reason={!ready && `Type ${WIPE_WORD} first.`} align="end" dim={false}>
          <Button type="button" disabled={running} onClick={onConfirm} className="min-h-11 py-0">
            {running ? 'Backing up and wiping…' : 'Wipe data'}
          </Button>
        </WhyDisabled>
      </div>
    </Modal>
  )
}

export function WipeCard({ highlighted = false }: { highlighted?: boolean }) {
  const client = useQueryClient()
  const [open, setOpen] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  const wipe = useMutation({
    mutationFn: wipeData,
    onSuccess: () => {
      setOpen(false)
      // Every page and cache reads the empty database from here on.
      void client.resetQueries()
    },
  })
  const close = () => {
    setOpen(false)
    wipe.reset()
    queueMicrotask(() => opener.current?.focus())
  }

  return (
    <Card
      as="section"
      id="sec-wipe"
      aria-labelledby="settings-wipe"
      className={`${CARD_CONTAINER} ${highlighted ? 'ring-2 ring-attention' : ''}`}
      style={{ borderTop: '4px solid var(--attention)' }}
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="settings-wipe" className="font-heading text-[1.375rem] leading-tight font-bold">
          Wipe data
        </h2>
        {wipe.isSuccess && <StatusPill status="good">Data wiped</StatusPill>}
      </div>
      <ZoneRow
        first
        left={
          <>
            <p className="m-0 text-fg">
              FitBit Port keeps one Google account's data. To switch to another account, wipe everything first, then connect the new one.
            </p>
            <p className="m-0 mt-2 text-sm text-fg-muted">
              A backup is always made first and kept forever. Your preferences, backups and logs stay.
            </p>
          </>
        }
        right={
          <>
            <div className="mt-2">
              <button
                ref={opener}
                type="button"
                onClick={() => {
                  wipe.reset()
                  setOpen(true)
                }}
                className="min-h-11 rounded-full border-[1.5px] border-attention px-[18px] font-semibold text-attention-text hover:bg-attention-bg"
              >
                Wipe data…
              </button>
            </div>
            {wipe.isSuccess && (
              <p role="status" className="m-0 mt-3 rounded-xl bg-good-bg px-3.5 py-2.5 text-sm font-semibold text-good-text">
                Everything was wiped. The backup was saved as <span className="break-all">{wipe.data.backup}</span>. Connect Google
                Health above to start again.
              </p>
            )}
          </>
        }
      />
      {open && (
        <WipeDialog
          running={wipe.isPending}
          error={wipe.isError ? wipe.error.message : null}
          onCancel={close}
          onConfirm={() => wipe.mutate(WIPE_WORD)}
        />
      )}
    </Card>
  )
}
