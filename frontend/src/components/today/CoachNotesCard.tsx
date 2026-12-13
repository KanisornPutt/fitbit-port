/* Coach notes (R4-08): the latest note the AI coach saved (with the user's
   yes), and "See all" for the last 30. Plain data from GET /api/coach/notes:
   no model is called here. Each listed note can be deleted after an in-page
   confirmation.

   R4-17: a note is an observation or a "thing to try". Open tries come first
   with Done / Skip (the user's own feedback, no confirmation, undoable); they
   are not a to-do list, so there are no due dates and skipped / no answer are
   plain neutral facts. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type CSSProperties, type ReactNode, useEffect, useState } from 'react'
import { type CoachNote, type CoachTryStatus, deleteCoachNote, fetchCoachNotes, updateCoachNote } from '../../lib/api'
import { formatDay } from '../../lib/dates'
import { useReducedMotion } from '../../lib/motion'
import { Card, CardHead, EmptyState } from '../ui'

const SOURCE_LABEL: Record<string, string> = {
  desktop: 'from Claude Desktop',
  chat: 'from the dashboard chat',
  digest: 'from the morning digest',
}

const sourceLabel = (source: string | null) => (source ? (SOURCE_LABEL[source] ?? `from ${source}`) : null)

export const UNDO_MS = 8000

/** What a note is, and for a try how it went: plain words, never a verdict. */
function kindLabel(note: CoachNote): string {
  if (note.kind === 'insight') return 'Insight'
  if (note.kind !== 'try') return 'Observation'
  if (note.expired) return 'Try · No answer'
  if (note.status === 'done') return 'Try · Done'
  if (note.status === 'skipped') return 'Try · Skipped'
  return 'Try · Open'
}

const isOpenTry = (n: CoachNote) => n.kind === 'try' && n.status === 'open' && !n.expired

type NoteBlock = { type: 'p'; text: string } | { type: 'ul'; items: string[] }

/** A note is paragraphs (blank-line separated) and runs of "- " lines (the morning
    digest's data bullets; Claude Desktop notes may use them too). */
export function parseNote(text: string): NoteBlock[] {
  const blocks: NoteBlock[] = []
  let para: string[] = []
  const flush = () => {
    if (para.length) blocks.push({ type: 'p', text: para.join(' ') })
    para = []
  }
  for (const raw of text.split('\n')) {
    // Plain-text notes; tolerate light markdown from the model: "**bold**", "# heading", "* item".
    const line = raw
      .trim()
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/^#{1,6}\s+/, '')
      .replace(/^[*•]\s+/, '- ')
    if (line.startsWith('- ') && line.slice(2).trim()) {
      flush()
      const last = blocks[blocks.length - 1]
      if (last?.type === 'ul') last.items.push(line.slice(2).trim())
      else blocks.push({ type: 'ul', items: [line.slice(2).trim()] })
    } else if (line) para.push(line)
    else flush()
  }
  flush()
  return blocks
}

/** "Label: value" -> muted semibold label, then the value. */
export function BulletItem({ text, fresh = false }: { text: string; fresh?: boolean }) {
  const i = text.indexOf(':')
  const cls = fresh ? 'fp-fade-fast' : undefined
  if (i < 1 || i > 24) return <li className={cls}>{text}</li>
  return (
    <li className={cls}>
      <span className="font-semibold text-fg-muted">{text.slice(0, i + 1)}</span> {text.slice(i + 1).trim()}
    </li>
  )
}

function NoteText({ text }: { text: string }) {
  return (
    <div className="grid gap-2">
      {parseNote(text).map((b, i) =>
        b.type === 'p' ? (
          <p key={i} className="m-0 text-[1.0625rem] leading-relaxed text-fg">
            {b.text}
          </p>
        ) : (
          <ul key={i} className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-x-7 gap-y-1 p-0 text-[0.9375rem] leading-snug text-fg tabular-nums">
            {b.items.map((item, j) => (
              <BulletItem key={j} text={item} />
            ))}
          </ul>
        ),
      )}
    </div>
  )
}

/** `showDate`: false inside the "See all" list, where a day heading already names it. */
function NoteBody({ note, showDate = true, showKind = false }: { note: CoachNote; showDate?: boolean; showKind?: boolean }) {
  const label = sourceLabel(note.source)
  const meta = [showDate ? `for ${formatDay(note.for_date)}` : null, label].filter(Boolean).join(' · ')
  return (
    <>
      {showKind && <p className="m-0 mb-1 text-sm font-semibold text-fg-muted">{kindLabel(note)}</p>}
      <NoteText text={note.note} />
      {meta && <p className="m-0 mt-1.5 text-sm text-fg-muted tabular-nums">{meta}</p>}
    </>
  )
}

function NoteRow({ note }: { note: CoachNote }) {
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState(false)
  const remove = useMutation({
    mutationFn: () => deleteCoachNote(note.id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['coach', 'notes'] }),
  })
  return (
    <li className="relative grid gap-2 border-t border-border py-3 first:border-t-0 first:pt-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <NoteBody note={note} showDate={false} showKind />
        </div>
        {!confirming && (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            aria-label={`Delete note for ${formatDay(note.for_date)}`}
            className="min-h-11 shrink-0 rounded-full px-3.5 text-sm font-semibold text-fg-muted hover:text-fg"
          >
            Delete
          </button>
        )}
      </div>
      {confirming && (
        <div role="alertdialog" aria-label="Delete this coach note?" className="flex flex-wrap items-center gap-3 rounded-[14px] bg-surface-2 p-3">
          <span className="text-[0.9375rem] font-semibold text-fg">Delete this note? This can't be undone.</span>
          <button
            type="button"
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
            className="min-h-11 rounded-full bg-main-text px-[18px] font-heading font-bold text-on-main disabled:bg-track disabled:text-fg-muted"
          >
            {remove.isPending ? 'Deleting…' : 'Delete note'}
          </button>
          <button type="button" onClick={() => setConfirming(false)} className="min-h-11 rounded-full px-3.5 text-sm font-semibold text-fg-muted hover:text-fg">
            Keep it
          </button>
          <span aria-live="polite" className="text-sm font-semibold text-attention-text">
            {remove.isError && "Couldn't delete the note. Try again."}
          </span>
        </div>
      )}
    </li>
  )
}

const ANSWER_WORD: Record<string, string> = { done: 'Done', skipped: 'Skipped' }

/** One open try with Done / Skip. After answering it stays for a few seconds as
    its outcome with an Undo (back to open); the parent drops it after UNDO_MS. */
export function TryRow({
  note,
  answer,
  onAnswered,
  onUndone,
  save = updateCoachNote,
}: {
  note: CoachNote
  answer?: CoachTryStatus
  onAnswered: (s: CoachTryStatus) => void
  onUndone: () => void
  /** How an answer is stored. Only the dev Motion preview (0.12.1, RB-01) passes its own, so nothing is written. */
  save?: (id: number, status: CoachTryStatus) => Promise<unknown>
}) {
  const queryClient = useQueryClient()
  const set = useMutation({
    mutationFn: (status: CoachTryStatus) => save(note.id, status),
    onSuccess: (_data, status) => {
      if (status === 'open') onUndone()
      else onAnswered(status)
      return queryClient.invalidateQueries({ queryKey: ['coach', 'notes'] })
    },
  })
  const reduced = useReducedMotion()
  const btn = 'min-h-11 min-w-11 rounded-full px-[18px] text-sm font-semibold disabled:opacity-60'
  return (
    // `relative`: the Undo bar (absolute, bottom-0) runs along this row, not the card or the page (RM-06; found with /dev/motion, 0.12.1).
    <li className="relative grid gap-2 border-t border-border py-3 first:border-t-0 first:pt-0">
      <NoteBody note={note} />
      {answer ? (
        <div className="flex flex-wrap items-center gap-3">
          <span role="status" className="text-sm font-semibold text-fg-muted">
            Marked {ANSWER_WORD[answer]?.toLowerCase()}.
          </span>
          <button type="button" disabled={set.isPending} onClick={() => set.mutate('open')} className="min-h-11 rounded-full px-3.5 text-sm font-semibold text-main-text hover:underline">
            Undo
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" disabled={set.isPending} onClick={() => set.mutate('done')} aria-label={`Done: ${note.note}`} className={`${btn} bg-main-text text-on-main`}>
            Done
          </button>
          <button type="button" disabled={set.isPending} onClick={() => set.mutate('skipped')} aria-label={`Skip: ${note.note}`} className={`${btn} border border-border text-fg hover:bg-surface-2`}>
            Skip
          </button>
        </div>
      )}
      <span aria-live="polite" className="text-sm font-semibold text-attention-text">
        {set.isError && "Couldn't save that. Try again."}
      </span>
      {answer && !reduced && (
        <span
          aria-hidden="true"
          data-testid="undo-bar"
          className="fp-undo-bar absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-main"
          style={{ '--fp-undo-ms': `${UNDO_MS}ms` } as CSSProperties}
        />
      )}
    </li>
  )
}

/** Notes grouped under their day, newest day first (the API returns newest saved first). */
function groupByDay(notes: CoachNote[]): [string, CoachNote[]][] {
  const groups = new Map<string, CoachNote[]>()
  for (const n of [...notes].sort((a, b) => b.for_date.localeCompare(a.for_date))) {
    groups.set(n.for_date, [...(groups.get(n.for_date) ?? []), n])
  }
  return [...groups]
}

export function CoachNotesCard({ footer }: { footer?: ReactNode } = {}) {
  const query = useQuery({ queryKey: ['coach', 'notes'], queryFn: () => fetchCoachNotes(30) })
  const [showAll, setShowAll] = useState(false)
  const notes = query.data?.notes ?? []
  // Just-answered tries stay visible (as their outcome, with Undo) for a few seconds.
  const [recent, setRecent] = useState<Record<number, CoachTryStatus>>({})
  const [timers] = useState(() => new Map<number, ReturnType<typeof setTimeout>>())
  useEffect(() => () => timers.forEach(clearTimeout), [timers])
  const forget = (id: number) => {
    clearTimeout(timers.get(id))
    timers.delete(id)
    setRecent((r) => Object.fromEntries(Object.entries(r).filter(([k]) => Number(k) !== id)))
  }
  const remember = (id: number, status: CoachTryStatus) => {
    setRecent((r) => ({ ...r, [id]: status }))
    clearTimeout(timers.get(id))
    timers.set(id, setTimeout(() => forget(id), UNDO_MS))
  }
  const tries = notes.filter((n) => isOpenTry(n) || n.id in recent)
  const latestObservation = notes.find((n) => n.kind !== 'try') ?? (tries.length ? undefined : notes[0])
  const latest = tries[0] ?? latestObservation

  return (
    <Card as="section" aria-labelledby="coach-notes-h" className="@container">
      <CardHead
        id="coach-notes-h"
        title="Coach notes"
        aside={
          notes.length > 1 && (
            <button
              type="button"
              aria-expanded={showAll}
              aria-controls="coach-notes-all"
              onClick={() => setShowAll((v) => !v)}
              className="min-h-11 rounded-full px-3.5 text-sm font-semibold text-main-text hover:underline"
            >
              {showAll ? 'Show less' : 'See all'}
            </button>
          )
        }
      />
      {query.isLoading ? (
        <p className="m-0 text-fg-muted" role="status">
          Loading…
        </p>
      ) : query.isError ? (
        <p className="m-0 text-attention-text" role="alert">
          Could not load coach notes. Check that the backend is running, then reload.
        </p>
      ) : !latest ? (
        <EmptyState title="No coach notes yet.">Ask Claude to save one after a check-in.</EmptyState>
      ) : showAll ? (
        <div id="coach-notes-all" className="grid gap-4">
          {groupByDay(notes).map(([day, group]) => (
            <section key={day} aria-label={formatDay(day)}>
              <h3 className="mb-2 text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase tabular-nums">{formatDay(day)}</h3>
              <ul className="m-0 list-none p-0">
                {group.map((n) => (
                  <NoteRow key={n.id} note={n} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        <div id="coach-notes-all" className={`grid gap-4 ${tries.length > 0 && latestObservation ? '@[770px]:grid-cols-[5fr_7fr] @[770px]:gap-0' : ''}`}>
          {tries.length > 0 && (
            <section aria-label="Things to try" className={`min-w-0 ${latestObservation ? '@[770px]:pr-8' : ''}`}>
              <h3 className="mb-2 text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">Things to try</h3>
              <ul className="m-0 list-none p-0">
                {tries.map((n) => (
                  <TryRow key={n.id} note={n} answer={recent[n.id]} onAnswered={(s) => remember(n.id, s)} onUndone={() => forget(n.id)} />
                ))}
              </ul>
            </section>
          )}
          {latestObservation && (
            <section
              aria-label="Latest observation"
              className={`min-w-0 ${tries.length > 0 ? 'border-t border-border pt-4 @[770px]:border-t-0 @[770px]:border-l @[770px]:pt-0 @[770px]:pl-8' : ''}`}
            >
              {/* Only needed to tell it apart from the tries beside it. */}
              {tries.length > 0 && (
                <h3 className="mb-2 text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">Latest observation</h3>
              )}
              <NoteBody note={latestObservation} />
            </section>
          )}
        </div>
      )}
      {!showAll && footer}
    </Card>
  )
}
