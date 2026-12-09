/* The one journal check-in (R2-01…R2-08), used by Today and Journal.
   "Progressive" layout: four steps on one scrolling card, each unlocking in
   place below the previous. A sticky step bar tracks the current step from
   scroll position; Save is pinned at the bottom. A dialog from 768px up, a
   full-screen sheet below. Approved mockup: design/mockups/journal-checkin
   (variant B). */

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useId, useLayoutEffect, useReducer, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { type JournalEntry, type JournalOptions, postJournal } from '../../lib/api'
import { formatDay, localDateKey } from '../../lib/dates'
import { WhyDisabled } from '../ui'
import { MoodPicker } from './MoodPicker'
import { GlyphIcon } from './icons'
import {
  type MoodGroup,
  STEP_NAMES,
  type StepNumber,
  draftFromEntry,
  buildPayload,
  groupOrder,
  isStepDone,
  moodLabel,
  notePrompt,
  orderMessage,
  tagLabel,
} from './logic'
import { initialState, reducer } from './state'
import { btnGhost, btnPrimary, pillBase } from './styles'
import { useJournalOptions } from './useJournalOptions'

const STEPS: StepNumber[] = [1, 2, 3, 4]
const prefersReducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

export function CheckIn({
  date,
  entry,
  initialMood,
  onClose,
  onSaved,
}: {
  /** The day being logged. Always comes from the caller (the calendar or "today"). */
  date: string
  /** The existing entry, when editing. */
  entry?: JournalEntry | null
  /** A mood already picked on the Today card. */
  initialMood?: number
  onClose: () => void
  onSaved?: (saved: JournalEntry) => void
}) {
  const { options, isLoading, isError } = useJournalOptions()
  const isNew = !entry
  const isToday = date === localDateKey()
  const titleId = useId()

  const [state, dispatch] = useReducer(reducer, undefined, () => {
    const draft = draftFromEntry(entry)
    if (!entry && initialMood) draft.rating = initialMood
    return initialState(draft, isNew)
  })
  const { draft, skipped, reached, open, err } = state

  const [cur, setCur] = useState<StepNumber>(isNew && initialMood ? 2 : 1)
  const [scrollReq, setScrollReq] = useState<{ step: StepNumber; focus: boolean; n: number } | null>(
    isNew && initialMood ? { step: 2, focus: false, n: 0 } : null,
  )
  const dialogRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const jumpAt = useRef(0)

  const queryClient = useQueryClient()
  const mutation = useMutation({
    mutationFn: postJournal,
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: ['journal'] })
      onSaved?.(saved)
      onClose()
    },
  })

  /* ---- modal behaviour: inert page, no page scroll, focus in and back out ---- */
  useLayoutEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    const root = document.getElementById('root')
    const html = document.documentElement
    const prevOverflow = html.style.overflow
    if (isNew && initialMood) jumpAt.current = Date.now()
    root?.setAttribute('inert', '')
    html.style.overflow = 'hidden'
    return () => {
      root?.removeAttribute('inert')
      html.style.overflow = prevOverflow
      if (opener && document.contains(opener)) opener.focus({ preventScroll: true })
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- mount only
  }, [])

  const focusedOnce = useRef(false)
  useEffect(() => {
    if (focusedOnce.current || !options) return
    focusedOnce.current = true
    const target = dialogRef.current?.querySelector<HTMLElement>('[data-autofocus]') ?? dialogRef.current?.querySelector<HTMLElement>('button[aria-pressed]')
    target?.focus({ preventScroll: true })
  }, [options])

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault()
        onClose()
        return
      }
      if (ev.key !== 'Tab' || !dialogRef.current) return
      const items = [...dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), textarea:not([disabled])')]
      if (!items.length) return
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (!dialogRef.current.contains(active)) {
        first.focus()
        ev.preventDefault()
      } else if (ev.shiftKey && active === first) {
        last.focus()
        ev.preventDefault()
      } else if (!ev.shiftKey && active === last) {
        first.focus()
        ev.preventDefault()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  /* ---- jumping to a step ---- */
  const requestScroll = useCallback((step: StepNumber, focus: boolean) => {
    jumpAt.current = Date.now()
    setCur(step)
    setScrollReq((r) => ({ step, focus, n: (r?.n ?? 0) + 1 }))
  }, [])

  useEffect(() => {
    if (!scrollReq) return
    const body = bodyRef.current
    const sec = body?.querySelector<HTMLElement>(`[data-sec="${scrollReq.step}"]`)
    if (!body || !sec) return
    if (typeof body.scrollTo === 'function') body.scrollTo({ top: Math.max(0, sec.offsetTop - 4), behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
    if (scrollReq.focus) sec.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true })
  }, [scrollReq])

  /* ---- current step from scroll position ---- */
  useEffect(() => {
    const body = bodyRef.current
    if (!body || typeof IntersectionObserver === 'undefined') return
    const vis: Record<number, number> = {}
    let atEnd = false
    const io = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          if (en.target === endRef.current) {
            atEnd = en.isIntersecting
            continue
          }
          const n = Number((en.target as HTMLElement).dataset.sec)
          const rb = en.rootBounds
          const byRoot = rb && rb.height ? en.intersectionRect.height / rb.height : 0
          vis[n] = en.isIntersecting ? Math.max(en.intersectionRatio, byRoot) : 0
        }
        if (Date.now() - jumpAt.current < 900) return
        let next: StepNumber | null = null
        for (const k of STEPS) if (k <= reached && vis[k] >= 0.4) { next = k; break }
        if (atEnd && body.scrollTop > 0 && reached >= 4) next = 4
        if (next === null) for (const k of STEPS) if (k <= reached && vis[k] > 0) { next = k; break }
        if (next) setCur(next)
      },
      { root: body, threshold: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1] },
    )
    body.querySelectorAll('[data-sec]').forEach((el) => io.observe(el))
    if (endRef.current) io.observe(endRef.current)
    return () => io.disconnect()
  }, [reached, options])

  /* ---- actions ---- */
  function pickMood(value: number) {
    const first = !state.guided
    dispatch({ type: 'mood', value })
    if (first) requestScroll(2, false)
  }

  function advance(from: StepNumber) {
    dispatch({ type: 'advance', from })
    requestScroll((from + 1) as StepNumber, false)
  }

  function jump(step: StepNumber) {
    dispatch({ type: 'jump', step })
    if (step <= reached) requestScroll(step, true)
  }

  function save() {
    if (draft.rating === null || !options) {
      dispatch({ type: 'error' })
      return
    }
    if (mutation.isPending) return
    mutation.mutate(buildPayload(date, draft, options))
  }

  const done = (n: StepNumber) => n <= reached && isStepDone(n, draft, skipped)
  const doneCount = STEPS.filter(done).length
  const dayLabel = isToday ? 'today' : formatDay(date)
  const title = `${isNew ? 'Log' : 'Edit'} ${dayLabel}`
  const stepTitle = (n: StepNumber) =>
    ({ 1: `How did ${dayLabel} feel?`, 2: 'Which feelings fit?', 3: 'What shaped your day?', 4: 'Anything to add?' })[n]

  const dialog = (
    <div className="fixed inset-0 z-[60] flex items-stretch justify-center bg-[color-mix(in_srgb,#000_52%,transparent)] md:items-center md:px-6 md:py-14">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex h-dvh w-full flex-col overflow-hidden bg-surface text-fg md:h-[820px] md:max-h-full md:w-[680px] md:max-w-full md:rounded-[20px] md:border md:border-border md:shadow-[0_30px_80px_-20px_rgba(0,0,0,0.5)]"
      >
        {/* Sticky header: title + step bar */}
        <div className="relative z-[2] flex-none border-b border-border bg-[linear-gradient(180deg,var(--main-tint),var(--surface))] px-4 pt-3.5 md:px-5 md:pt-[18px]">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-sm font-semibold tracking-[0.09em] text-main-text uppercase">Journal check-in</div>
              <h2 id={titleId} className="font-heading text-[clamp(1.375rem,1.1rem+1vw,1.75rem)] leading-[1.15] font-bold">
                {title}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close check-in without saving"
              className="inline-flex h-11 w-11 flex-none cursor-pointer items-center justify-center rounded-full border-[1.5px] border-rule bg-surface"
            >
              <GlyphIcon name="close" size={20} />
            </button>
          </div>
          <p className="mt-2.5 mb-1.5 text-[0.9375rem] font-semibold">
            Step {cur} of 4 <span className="font-medium text-fg-muted">· {STEP_NAMES[cur - 1]} · {doneCount} of 4 done</span>
          </p>
          <div role="group" aria-label="Steps" className="grid grid-cols-4 gap-1.5 pb-3">
            {STEPS.map((k) => {
              const locked = k > reached
              const isDone = !locked && done(k)
              return (
                <WhyDisabled
                  key={k}
                  reason={locked && 'Finish the earlier steps first.'}
                  align={k <= 2 ? 'start' : 'end'}
                  dim={false}
                  keepClick
                  wrapperClassName="relative flex min-w-0"
                >
                  <button
                    type="button"
                    data-step={k}
                    aria-current={k === cur ? 'step' : undefined}
                    aria-disabled={locked || undefined}
                    onClick={() => jump(k)}
                    className={`flex min-h-11 w-full cursor-pointer flex-col items-start justify-end gap-1.5 px-0.5 text-left text-sm ${
                      locked ? 'cursor-not-allowed font-medium text-fg-muted' : k === cur ? 'font-extrabold' : 'font-semibold'
                    }`}
                  >
                    <span className={`relative block h-1.5 w-full overflow-hidden rounded-full bg-track ${k === cur ? 'shadow-[0_0_0_2px_var(--main-tint),0_0_0_4px_var(--main-text)]' : ''}`}>
                      <i
                        className="absolute inset-y-0 left-0 block rounded-full bg-main-text transition-[width] duration-300 motion-reduce:transition-none"
                        style={{ width: isDone || k === cur ? '100%' : '0%' }}
                      />
                    </span>
                    <span className="[overflow-wrap:anywhere]">
                      {locked ? (
                        <GlyphIcon name="lock" size={13} className="mr-1 inline align-[-1px]" />
                      ) : isDone ? (
                        <GlyphIcon name="tick" size={13} className="mr-1 inline align-[-1px] text-main-text" />
                      ) : (
                        `${k} `
                      )}
                      {STEP_NAMES[k - 1]}
                      {isDone && <span className="sr-only"> (done)</span>}
                      {locked && <span className="sr-only"> (locked)</span>}
                    </span>
                  </button>
                </WhyDisabled>
              )
            })}
          </div>
        </div>

        {/* Scrolling body */}
        <div ref={bodyRef} className="relative grid min-h-0 flex-1 content-start gap-4 overflow-auto p-4 md:p-5">
          {isLoading && <p className="text-fg-muted" role="status">Loading the check-in…</p>}
          {isError && (
            <p role="alert" className="rounded-[10px] bg-attention-bg px-3 py-2 font-semibold text-attention-text">
              Could not load the check-in options. Check that the backend is running, then try again.
            </p>
          )}
          {options && (
            <>
              <Section n={1} cur={cur} reached={reached} done={done(1)} title={stepTitle(1)} required>
                <MoodPicker moods={options.moods} value={draft.rating} onPick={pickMood} />
                {err ? (
                  <p role="alert" className="flex items-start gap-2 rounded-[10px] bg-attention-bg px-3 py-2 text-[0.9375rem] font-semibold text-attention-text">
                    <GlyphIcon name="info" size={16} className="mt-1" />
                    <span>Pick a mood first. It unlocks the other steps.</span>
                  </p>
                ) : (
                  draft.rating === null && (
                    <p className="flex items-start gap-2 text-[0.9375rem] text-fg-muted">
                      <GlyphIcon name="info" size={16} className="mt-1" />
                      <span>Mood is the only required step. The rest unlock once you pick one.</span>
                    </p>
                  )
                )}
              </Section>

              <Section n={2} cur={cur} reached={reached} done={done(2)} title={stepTitle(2)} lockedHint="Unlocks after Mood is picked">
                <TagGroups options={options} rating={draft.rating} tags={draft.tags} open={open} dispatch={dispatch} />
                <NextRow filled={draft.tags.length > 0 || skipped.includes(2)} onClick={() => advance(2)} />
              </Section>

              <Section n={3} cur={cur} reached={reached} done={done(3)} title={stepTitle(3)} lockedHint="Unlocks after Feelings is done or skipped">
                <div>
                  <h4 className="mb-2.5 font-heading text-base font-bold">What shaped your day?</h4>
                  <div className="flex flex-wrap gap-2">
                    {options.factors.map((f) => (
                      <Chip key={f.id} pressed={draft.factors.includes(f.id)} icon={f.id} onClick={() => dispatch({ type: 'toggle', field: 'factors', id: f.id })} invert>
                        {f.label}
                      </Chip>
                    ))}
                  </div>
                </div>
                <div className="mt-2 border-t border-dashed border-rule pt-4">
                  <h4 className="mb-2.5 font-heading text-base font-bold">Today I had…</h4>
                  <div className="flex flex-wrap gap-2">
                    {options.habits.map((h) => (
                      <Chip key={h.id} pressed={draft.habits.includes(h.id)} icon={h.id} onClick={() => dispatch({ type: 'toggle', field: 'habits', id: h.id })} invert>
                        {h.label}
                      </Chip>
                    ))}
                  </div>
                </div>
                <NextRow filled={draft.factors.length + draft.habits.length > 0 || skipped.includes(3)} onClick={() => advance(3)} />
              </Section>

              <Section n={4} cur={cur} reached={reached} done={done(4)} title={stepTitle(4)} lockedHint="Unlocks after Factors is done or skipped">
                <Recap options={options} draft={draft} />
                <label htmlFor={`${titleId}-note`} className="block font-heading font-bold">
                  Your note
                </label>
                <textarea
                  id={`${titleId}-note`}
                  value={draft.note}
                  onChange={(e) => dispatch({ type: 'note', value: e.target.value })}
                  placeholder={notePrompt(draft, options)}
                  className="block min-h-[132px] w-full resize-y rounded-xl border-[1.5px] border-rule bg-surface-2 bg-[repeating-linear-gradient(180deg,transparent_0_27px,var(--border)_27px_28px)] px-3.5 py-3 text-fg placeholder:text-fg-muted placeholder:opacity-100"
                  style={{ lineHeight: '28px' }}
                />
                <p className="flex items-start gap-2 text-[0.9375rem] text-fg-muted">
                  <GlyphIcon name="info" size={16} className="mt-1" />
                  <span>The prompt is only a hint. It is never saved or filled in for you.</span>
                </p>
              </Section>
            </>
          )}
          <div ref={endRef} style={{ height: 1 }} />
        </div>

        {/* Pinned footer */}
        <div className="flex flex-none flex-wrap items-center gap-2.5 border-t border-border bg-surface px-4 pt-2.5 pb-[calc(10px+env(safe-area-inset-bottom))] md:px-5 md:pt-3 md:pb-[calc(12px+env(safe-area-inset-bottom))]">
          <button type="button" onClick={onClose} className={btnGhost}>
            Cancel
          </button>
          {mutation.isError && (
            <p role="alert" className="m-0 text-sm font-semibold text-attention-text">
              Could not save. Try again.
            </p>
          )}
          <span className="flex-1" />
          <WhyDisabled reason={!options ? 'Still loading…' : draft.rating === null && 'Pick how you felt first.'} align="end" dim={false} keepClick>
            <button
              type="button"
              onClick={save}
              aria-disabled={draft.rating === null || !options || mutation.isPending || undefined}
              className={btnPrimary}
            >
              {mutation.isPending ? 'Saving…' : 'Save'}
            </button>
          </WhyDisabled>
        </div>
      </div>
    </div>
  )

  return createPortal(dialog, document.body)
}

/* ---------------- pieces ---------------- */

function Section({
  n,
  cur,
  reached,
  done,
  title,
  required,
  lockedHint,
  children,
}: {
  n: StepNumber
  cur: StepNumber
  reached: StepNumber
  done: boolean
  title: string
  required?: boolean
  lockedHint?: string
  children?: React.ReactNode
}) {
  const locked = n > reached
  const id = useId()
  if (locked) {
    return (
      <section data-sec={n} aria-label={`${STEP_NAMES[n - 1]}, locked`} className="rounded-2xl border-[1.5px] border-dashed border-border bg-surface-2 p-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex h-7 w-7 flex-none items-center justify-center rounded-full bg-track text-fg-muted">
            <GlyphIcon name="lock" size={14} />
          </span>
          <h3 className="font-heading text-lg font-bold">
            {n}. {STEP_NAMES[n - 1]}
          </h3>
          <span className="ml-auto text-sm text-fg-muted">{lockedHint}</span>
        </div>
      </section>
    )
  }
  return (
    <section
      data-sec={n}
      aria-labelledby={id}
      className={`rounded-2xl border-[1.5px] bg-surface p-4 ${n === cur ? 'border-main-text shadow-[0_0_0_3px_var(--main-tint)]' : 'border-border'}`}
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="inline-flex h-7 w-7 flex-none items-center justify-center rounded-full bg-main-text font-heading text-[0.9375rem] font-extrabold text-on-main">
          {done ? <GlyphIcon name="tick" size={14} /> : n}
        </span>
        <h3 id={id} tabIndex={-1} className="font-heading text-lg font-bold focus:outline-none focus-visible:outline-3 focus-visible:outline-offset-[3px] focus-visible:outline-ink-text">
          {n}. {title}
        </h3>
        <span className={`${pillBase} ml-auto bg-surface-2 text-fg`}>{required ? 'Required' : 'Optional'}</span>
      </div>
      <div className="mt-3.5 grid gap-3.5">{children}</div>
    </section>
  )
}

function NextRow({ filled, onClick }: { filled: boolean; onClick: () => void }) {
  return (
    <div className="flex justify-end">
      <button type="button" onClick={onClick} className={btnGhost}>
        {filled ? 'Next' : 'Skip'}
      </button>
    </div>
  )
}

function Chip({
  pressed,
  icon,
  onClick,
  children,
  invert,
  tone,
}: {
  pressed: boolean
  icon?: string
  onClick: () => void
  children: React.ReactNode
  invert?: boolean
  tone?: MoodGroup
}) {
  const on = pressed
    ? invert
      ? 'border-fg bg-fg font-semibold text-surface'
      : tone === 'unpleasant'
        ? 'border-ink-text bg-ink-tint font-semibold text-ink-text'
        : 'border-main-text bg-main-tint font-semibold text-main-text'
    : 'border-rule bg-surface font-medium hover:border-rule-strong'
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border-[1.5px] px-3.5 py-2 text-[0.9375rem] transition-[background,border-color] duration-150 motion-reduce:transition-none ${on}`}
    >
      {pressed && !invert && <GlyphIcon name="tick" size={18} />}
      {icon && <GlyphIcon name={icon} size={18} className={pressed ? '' : 'text-fg-muted'} />}
      {children}
    </button>
  )
}

function TagGroups({
  options,
  rating,
  tags,
  open,
  dispatch,
}: {
  options: JournalOptions
  rating: number | null
  tags: string[]
  open: Record<MoodGroup, boolean>
  dispatch: React.Dispatch<import('./state').CheckInAction>
}) {
  return (
    <>
      <p className="m-0 flex items-start gap-2 text-sm text-fg-muted">
        <GlyphIcon name="info" size={16} className="mt-1" />
        <span>{orderMessage(rating)} Every feeling is always available, so mixed days are fine.</span>
      </p>
      <div>
        {groupOrder(rating).map((g) => {
          const list = options.mood_tags[g]
          const n = list.filter((t) => tags.includes(t)).length
          const isOpen = open[g]
          const name = g === 'pleasant' ? 'Pleasant' : 'Unpleasant'
          return (
            <div key={g} className={`rounded-[14px] border border-border bg-surface px-3.5 pt-1.5 [&+&]:mt-3.5 ${isOpen ? 'pb-3.5' : 'pb-1.5'}`}>
              <h4>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => dispatch({ type: 'group', group: g })}
                  className={`flex min-h-11 w-full cursor-pointer items-center gap-2 text-left font-heading text-base font-bold ${g === 'pleasant' ? 'text-main-text' : 'text-ink-text'}`}
                >
                  <GlyphIcon name={g === 'pleasant' ? 'sunny' : 'cloud'} size={20} />
                  {name}
                  <span className="font-sans text-sm font-medium text-fg-muted">
                    · {list.length} feelings{n ? `, ${n} selected` : ''}
                  </span>
                  <GlyphIcon name="chev" size={18} className={`ml-auto text-fg-muted transition-transform duration-150 motion-reduce:transition-none ${isOpen ? 'rotate-180' : ''}`} />
                </button>
              </h4>
              {isOpen && (
                <div className="mt-1 flex flex-wrap gap-2">
                  {list.map((t) => (
                    <Chip key={t} pressed={tags.includes(t)} tone={g} onClick={() => dispatch({ type: 'toggle', field: 'tags', id: t })}>
                      {tagLabel(t)}
                    </Chip>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </>
  )
}

function Recap({ options, draft }: { options: JournalOptions; draft: ReturnType<typeof draftFromEntry> }) {
  const labelOf = (id: string) => options.factors.find((f) => f.id === id)?.label ?? id
  const bits = [draft.tags.map(tagLabel).join(', '), draft.factors.map(labelOf).join(', ')].filter(Boolean).join(' · ')
  if (draft.rating === null && !bits) return null
  return (
    <p className="m-0 text-[0.9375rem] text-fg-muted">
      <b className="font-semibold text-fg">{moodLabel(options, draft.rating)}</b>
      {bits ? ` · ${bits}` : ''}
    </p>
  )
}
