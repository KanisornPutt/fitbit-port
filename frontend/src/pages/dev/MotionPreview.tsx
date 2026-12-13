/* Dev-only Motion preview (release 0.12.1, RB-01/RB-02): the four 0.10 motion pieces that demo
   data can't set off (backlog item 6), each with buttons to start it. Real components, made-up
   props, no API writes. Routed at /dev/motion only when import.meta.env.DEV (see routes.tsx), so a
   production build has neither the route nor this module. */

import { type ReactNode, useCallback, useState } from 'react'
import { SavedToast } from '../../components/checkin/SavedToast'
import { ChatContext, NO_CHAT, type ActionState } from '../../components/coach/ChatProvider'
import { ConfirmCard } from '../../components/coach/ConfirmCard'
import { MoveDialog } from '../../components/settings/BackupFolderRow'
import { DeleteDialog } from '../../components/settings/LogsCard'
import { WipeDialog } from '../../components/settings/WipeCard'
import { TryRow, UNDO_MS } from '../../components/today/CoachNotesCard'
import { Card, CardHead, Masthead } from '../../components/ui'
import type { CoachNote, CoachTryStatus } from '../../lib/api'
import { prefersReducedMotion } from '../../lib/motion'

const REDUCED_KEY = 'fp-reduced-motion'
const FAKE_DELAY_MS = 600
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

const btn =
  'min-h-11 rounded-full border-[1.5px] border-rule-strong px-[18px] font-semibold text-fg hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-45'

function Section({ title, children, note }: { title: string; note: string; children: ReactNode }) {
  return (
    <Card>
      <CardHead title={title} />
      <p className="m-0 mb-3 text-sm text-fg-muted">{note}</p>
      {children}
    </Card>
  )
}

function ToastSection() {
  const [message, setMessage] = useState<string | null>(null)
  const [n, setN] = useState(0)
  const done = useCallback(() => setMessage(null), [])
  return (
    <Section title="Saved toast" note="Rises in, stays 3.2 s, fades out. Same component as the journal check-in.">
      <button
        type="button"
        className={btn}
        onClick={() => {
          setN((x) => x + 1)
          setMessage(`Saved to your journal (${n + 1})`)
        }}
      >
        Show toast
      </button>
      <SavedToast message={message} onDone={done} />
    </Section>
  )
}

function makeTry(id: number): CoachNote {
  const today = new Date().toISOString().slice(0, 10)
  return {
    id,
    created_at: `${today}T07:00:00`,
    note: 'Try a 10-minute walk after lunch today.',
    source: 'digest',
    for_date: today,
    kind: 'try',
    status: 'open',
    status_at: null,
    expired: false,
  }
}

function UndoSection() {
  const [round, setRound] = useState(1)
  const [answer, setAnswer] = useState<CoachTryStatus | undefined>()
  const [timer, setTimer] = useState<ReturnType<typeof setTimeout> | null>(null)
  const [gone, setGone] = useState(false)
  const save = async () => {
    await wait(FAKE_DELAY_MS)
  }
  const answered = (s: CoachTryStatus) => {
    setAnswer(s)
    if (timer) clearTimeout(timer)
    // As on Today: the answered try stays for UNDO_MS, then leaves the list.
    setTimer(setTimeout(() => setGone(true), UNDO_MS))
  }
  const undone = () => {
    if (timer) clearTimeout(timer)
    setAnswer(undefined)
  }
  const reset = () => {
    if (timer) clearTimeout(timer)
    setAnswer(undefined)
    setGone(false)
    setRound((r) => r + 1)
  }
  return (
    <Section title="Undo bar" note={`Answer the try: its outcome shows with Undo and a bar that runs ${UNDO_MS / 1000} s, then it leaves. Nothing is saved.`}>
      {/* The same wrapper as Today's "Things to try" list. */}
      <section aria-label="Things to try" className="min-w-0">
        <h3 className="mb-2 text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">Things to try</h3>
        <ul className="m-0 list-none p-0">
          {!gone && <TryRow key={round} note={makeTry(round)} answer={answer} onAnswered={answered} onUndone={undone} save={save} />}
        </ul>
        {gone && <p className="m-0 text-sm text-fg-muted">The try left the list.</p>}
      </section>
      <button type="button" className={`${btn} mt-3`} onClick={reset}>
        Reset
      </button>
    </Section>
  )
}

type DialogKind = 'logs' | 'wipe' | 'move' | null

function DialogsSection() {
  const [open, setOpen] = useState<DialogKind>(null)
  const [busy, setBusy] = useState(false)
  const close = () => {
    setOpen(null)
    setBusy(false)
  }
  // "Confirm" in any dialog shows the busy state for a moment, then closes, as a real run would.
  const run = async () => {
    setBusy(true)
    await wait(FAKE_DELAY_MS * 2)
    close()
  }
  return (
    <Section title="Settings dialogs" note="The real Settings dialogs with nothing behind them. Confirm shows the busy state, then closes. Esc, the backdrop and ✕ close them.">
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btn} onClick={() => setOpen('logs')}>
          Delete log files
        </button>
        <button type="button" className={btn} onClick={() => setOpen('wipe')}>
          Wipe all data
        </button>
        <button type="button" className={btn} onClick={() => setOpen('move')}>
          Move backups
        </button>
      </div>
      {open === 'logs' && <DeleteDialog running={busy} error={null} onCancel={close} onConfirm={run} />}
      {open === 'wipe' && <WipeDialog running={busy} error={null} onCancel={close} onConfirm={run} />}
      {open === 'move' && <MoveDialog count={12} bytes={48_000_000} busy={busy} error={null} onChoose={run} onClose={close} />}
    </Section>
  )
}

let nextAction = 1
function makeAction(): ActionState {
  const id = nextAction++
  return {
    action_id: `preview-${id}`,
    kind: id % 2 ? 'set_goal' : 'log_journal',
    summary: id % 2 ? 'Set your daily steps goal to 8,000.' : 'Log tonight: caffeine after 2 pm.',
    before: id % 2 ? { target: 7000 } : undefined,
    after: id % 2 ? { target: 8000 } : { caffeine_late: true },
    status: 'pending',
  }
}

function ConfirmSection() {
  const [cards, setCards] = useState<ActionState[]>([])
  const patch = (id: string, change: Partial<ActionState>) =>
    setCards((cs) => cs.map((c) => (c.action_id === id ? { ...c, ...change } : c)))
  const decide = async (_messageId: string, actionId: string, decision: 'confirm' | 'reject') => {
    patch(actionId, { busy: true })
    await wait(FAKE_DELAY_MS)
    patch(actionId, { busy: false, status: decision === 'confirm' ? 'done' : 'rejected' })
  }
  return (
    <Section title="Confirmation cards" note="A write the coach proposed. Save or Don't save plays the outcome. Nothing is written.">
      <ChatContext.Provider value={{ ...NO_CHAT, decide }}>
        <div className="grid gap-2">
          {cards.map((a) => (
            <ConfirmCard key={a.action_id} messageId="preview" action={a} />
          ))}
        </div>
      </ChatContext.Provider>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={btn} onClick={() => setCards((cs) => [...cs, makeAction()])}>
          Add card
        </button>
        <button type="button" className={btn} onClick={() => setCards([])}>
          Clear
        </button>
      </div>
    </Section>
  )
}

function ReducedSwitch() {
  const forced = typeof window !== 'undefined' && window.localStorage.getItem(REDUCED_KEY) === '1'
  const toggle = () => {
    if (forced) window.localStorage.removeItem(REDUCED_KEY)
    else window.localStorage.setItem(REDUCED_KEY, '1')
    window.location.reload()
  }
  return (
    <label className="inline-flex min-h-11 items-center gap-2 font-semibold">
      <input type="checkbox" checked={forced} onChange={toggle} className="h-5 w-5" />
      Reduced motion (testing key; reloads)
      <span className="text-sm font-normal text-fg-muted">{prefersReducedMotion() ? '· on now' : '· off now'}</span>
    </label>
  )
}

export default function MotionPreview() {
  return (
    <div className="grid gap-6">
      <Masthead kicker="Dev only · Motion" title="Motion preview" meta={<ReducedSwitch />} />
      <div className="grid gap-6 @[900px]:grid-cols-2">
        <ToastSection />
        <UndoSection />
        <DialogsSection />
        <ConfirmSection />
      </div>
    </div>
  )
}
