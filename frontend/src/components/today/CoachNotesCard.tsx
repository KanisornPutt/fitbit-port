/* Coach notes (R4-08): the latest note the AI coach saved (with the user's
   yes), and "See all" for the last 30. Plain data from GET /api/coach/notes:
   no model is called here. Each listed note can be deleted after an in-page
   confirmation. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { type CoachNote, deleteCoachNote, fetchCoachNotes } from '../../lib/api'
import { formatDay } from '../../lib/dates'
import { Card, CardHead, EmptyState } from '../ui'

const SOURCE_LABEL: Record<string, string> = {
  desktop: 'from Claude Desktop',
  chat: 'from the dashboard chat',
  digest: 'from the morning digest',
}

const sourceLabel = (source: string | null) => (source ? (SOURCE_LABEL[source] ?? `from ${source}`) : null)

/** `showDate`: false inside the "See all" list, where a day heading already names it. */
function NoteBody({ note, showDate = true }: { note: CoachNote; showDate?: boolean }) {
  const label = sourceLabel(note.source)
  const meta = [showDate ? `for ${formatDay(note.for_date)}` : null, label].filter(Boolean).join(' · ')
  return (
    <>
      <p className="m-0 text-[1.0625rem] leading-relaxed text-fg">{note.note}</p>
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
    <li className="grid gap-2 border-t border-border py-3 first:border-t-0 first:pt-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <NoteBody note={note} showDate={false} />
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

/** Notes grouped under their day, newest day first (the API returns newest saved first). */
function groupByDay(notes: CoachNote[]): [string, CoachNote[]][] {
  const groups = new Map<string, CoachNote[]>()
  for (const n of [...notes].sort((a, b) => b.for_date.localeCompare(a.for_date))) {
    groups.set(n.for_date, [...(groups.get(n.for_date) ?? []), n])
  }
  return [...groups]
}

export function CoachNotesCard() {
  const query = useQuery({ queryKey: ['coach', 'notes'], queryFn: () => fetchCoachNotes(30) })
  const [showAll, setShowAll] = useState(false)
  const notes = query.data?.notes ?? []
  const latest = notes[0]

  return (
    <Card as="section" aria-labelledby="coach-notes-h">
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
        <div id="coach-notes-all">
          <NoteBody note={latest} />
        </div>
      )}
    </Card>
  )
}
