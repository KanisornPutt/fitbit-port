/* R4-23: the coach's short note under a page's headline. It explains the headline and subtitle
   in a few casual sentences. The page never waits for it: the note fills in when ready, a
   failure is a small retry link, and when page notes are off (the Settings switch, or the
   coach is disabled on the server) nothing is drawn.

   A note is made only when the page opens and the server has none for this coach day (06:00
   local boundary), or when the user presses "New note" (the server caps those). */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type ReactNode, isValidElement, useEffect, useRef } from 'react'
import { type PageKey, type PageNote, PageNoteCapError, fetchPageNote, requestPageNote } from '../../lib/api'
import { formatDay, localDateKey } from '../../lib/dates'
import { Icon } from '../icons'

/** The plain text of a React node (the headline's <em> and the like flattened). */
export function nodeText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(nodeText).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return nodeText(node.props.children)
  return ''
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim()

export function PageCoachNote({
  page,
  headline,
  lede,
  numbers,
}: {
  page: PageKey
  headline: ReactNode
  lede?: ReactNode
  numbers?: Record<string, string | number>
}) {
  const client = useQueryClient()
  const key = ['page-note', page]
  const query = useQuery({ queryKey: key, queryFn: () => fetchPageNote(page), retry: false })
  const headlineText = squash(nodeText(headline))
  const ledeText = squash(nodeText(lede))
  const make = useMutation({
    mutationFn: (force: boolean) => requestPageNote(page, { headline: headlineText, lede: ledeText, numbers, force }),
    onSuccess: (note: PageNote) => client.setQueryData(key, note),
  })

  // First visit of a coach day: ask once. A failure waits for the retry link.
  const asked = useRef<string | null>(null)
  const status = query.data?.status
  useEffect(() => {
    if (status === 'none' && headlineText && asked.current !== page && !make.isPending) {
      asked.current = page
      make.mutate(false)
    }
  }, [status, headlineText, page, make])

  const data = query.data
  if (!data || (data.status !== 'ok' && data.status !== 'none')) return null

  const note = data.status === 'ok' ? data : null
  const busy = make.isPending
  const capped = make.error instanceof PageNoteCapError
  const failed = make.isError && !capped
  const noNoteYet = !note

  return (
    <section aria-label="Coach note" className="mb-6 rounded-2xl border border-border bg-surface px-4 py-3.5">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="flex items-center gap-1.5 text-xs font-semibold tracking-[0.08em] text-main-text uppercase">
          <Icon name="chat" size={14} />
          Coach
        </span>
        {note?.created_at && <span className="text-xs text-fg-muted tabular-nums">{writtenLabel(note.created_at)}</span>}
      </div>
      {note && <p className={`m-0 text-base leading-relaxed text-fg ${busy ? 'opacity-60' : ''}`}>{note.text}</p>}
      {busy && (
        <p role="status" className="m-0 mt-1 text-sm text-fg-muted">
          {noNoteYet ? 'The coach is writing a note…' : 'Writing a new note…'}
        </p>
      )}
      {failed && !busy && (
        <p role="alert" className="m-0 text-sm text-fg-muted">
          Couldn't write a note.{' '}
          <button
            type="button"
            onClick={() => make.mutate(!noNoteYet)}
            className="-my-3 inline-flex min-h-11 items-center font-semibold text-main-text underline underline-offset-2"
          >
            Try again
          </button>
        </p>
      )}
      {note && (
        <div className="-mb-2 mt-1 flex flex-wrap items-center gap-x-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => make.mutate(true)}
            className="inline-flex min-h-11 items-center text-sm font-semibold text-main-text hover:underline disabled:opacity-50"
          >
            Write a new note
          </button>
          {make.error instanceof PageNoteCapError && (
            <span role="status" className="text-sm text-fg-muted">
              {make.error.message}
            </span>
          )}
        </div>
      )}
    </section>
  )
}

/** "Written 6:31 PM", or "Written Sun, Dec 6 · 11:40 PM" when the note is from an earlier date
 *  (a coach day runs until 6 am, so a note can carry over past midnight). */
export function writtenLabel(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  // created_at is UTC; show it in local time (formatClock reads the string's own wall time).
  const h = d.getHours()
  const clock = `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
  const sameDay = localDateKey(d) === localDateKey()
  return sameDay ? `Written ${clock}` : `Written ${formatDay(localDateKey(d))} · ${clock}`
}
