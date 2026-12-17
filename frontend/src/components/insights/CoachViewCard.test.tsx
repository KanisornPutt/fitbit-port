import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CoachNote, WeeklyState } from '../../lib/api'
import { ChatContext, NO_CHAT } from '../coach/ChatProvider'
import { WeeklyReviewSettings } from '../settings/WeeklyReviewSettings'
import { CoachViewCard, WeeklyReadyLine } from './CoachViewCard'
import { summarizeTries } from './coachView'

const review = (id: number, start: string, end: string, text: string) => ({ id, start, end, text, created_at: `${end}T01:00:00Z` })
const TEXT = 'A steadier week.\n\n- Sleep: 7h 10m a night\n- Recovery: about 72\n- Next week: keep the earlier bedtime'

const state = (over: Partial<WeeklyState> = {}): WeeklyState => ({
  latest: review(3, '2026-12-06', '2026-12-12', TEXT),
  previous: [review(2, '2026-11-29', '2026-12-05', 'Older week.\n\n- Sleep: 6h 50m')],
  enabled: true,
  day: 0,
  day_name: 'Sunday',
  next_review_day: '2026-12-13',
  is_review_day: true,
  coach_enabled: true,
  running: false,
  manual_runs_left: 3,
  last_run_at: null,
  last_status: null,
  ...over,
})

const note = (over: Partial<CoachNote>): CoachNote => ({
  id: 1, created_at: '2026-12-01T00:00:00Z', note: 'x', source: 'chat', for_date: daysAgo(1), kind: 'note',
  status: null, status_at: null, expired: false, ...over,
})

function daysAgo(n: number) {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function stub(initial: WeeklyState | null, onRun?: () => WeeklyState, notes: CoachNote[] | null = []) {
  const calls: { url: string; init?: RequestInit }[] = []
  let current = initial
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      if (url.startsWith('/api/coach/notes')) return notes ? { ok: true, json: async () => ({ notes }) } : { ok: false, status: 500, json: async () => ({}) }
      if (current === null) return { ok: false, status: 404, json: async () => ({ detail: 'Not Found' }) }
      if (url === '/api/coach/weekly/run') current = onRun ? onRun() : { ...current, running: true }
      else if (url === '/api/coach/weekly/settings') current = { ...current, ...JSON.parse(String(init?.body)) } as WeeklyState
      return { ok: true, json: async () => current }
    }),
  )
  return calls
}

function wrap(node: ReactNode, prefill = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <ChatContext.Provider value={{ ...NO_CHAT, prefill }}>
        <MemoryRouter>{node}</MemoryRouter>
      </ChatContext.Provider>
    </QueryClientProvider>,
  )
  return prefill
}

afterEach(() => vi.unstubAllGlobals())

const ago = (sec: number) => new Date(Date.now() - sec * 1000).toISOString()

describe('Coach writing state (backlog 25)', () => {
  it('re-run: dots, dimmed latest review, one status line, time line and bar', async () => {
    stub(state({ running: true, running_since: ago(42), usual_seconds: 60 }))
    wrap(<CoachViewCard />)
    const time = await screen.findByTestId('review-time')
    expect(time).toHaveTextContent(/^0:4\d so far · usually about 1 min · you can leave this page, it keeps going$/)
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.getByRole('status')).toHaveTextContent('Writing a review of the last 7 days…')
    expect(screen.getByText('A steadier week.').closest('.fp-breathe-old')).not.toBeNull()
    expect(screen.queryByTestId('writing-skeleton')).toBeNull()
    expect(document.querySelector('.fp-dots')).not.toBeNull()
    const bar = screen.getByTestId('review-bar')
    expect(bar.parentElement).toHaveAttribute('aria-hidden', 'true')
    expect(bar.style.transform).toMatch(/^scaleX\(0\.[67]/)
  })

  it('first review: a skeleton instead of the empty state; no history says "usually 1–2 min"', async () => {
    stub(state({ latest: null, previous: [], running: true, running_since: ago(10), usual_seconds: null }))
    wrap(<CoachViewCard />)
    expect(await screen.findByTestId('writing-skeleton')).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByTestId('review-time')).toHaveTextContent('usually 1–2 min')
    expect(screen.queryByText('No weekly review yet.')).toBeNull()
  })

  it('says "usually under a minute" for a short history, and "taking longer than usual" after twice that', async () => {
    stub(state({ running: true, running_since: ago(30), usual_seconds: 30 }))
    wrap(<CoachViewCard />)
    expect(await screen.findByTestId('review-time')).toHaveTextContent('usually under a minute')
    expect(screen.getByTestId('review-time')).not.toHaveTextContent('taking longer')
    cleanup()
    stub(state({ running: true, running_since: ago(130), usual_seconds: 60 }))
    wrap(<CoachViewCard />)
    expect(await screen.findByTestId('review-time')).toHaveTextContent('· taking longer than usual, still working')
    expect(screen.getByTestId('review-bar').style.transform).toBe('scaleX(0.95)')
  })

  it('shows no time line when idle', async () => {
    stub(state())
    wrap(<CoachViewCard />)
    await screen.findByText('A steadier week.')
    expect(screen.queryByTestId('review-time')).toBeNull()
    expect(document.querySelector('.fp-dots')).toBeNull()
  })

  it('Settings: dots, time and a disabled Writing… button while running', async () => {
    stub(state({ running: true, running_since: ago(65), usual_seconds: 60 }))
    wrap(<WeeklyReviewSettings Switch={() => null} />)
    expect(await screen.findByText('Writing a review now…')).toBeInTheDocument()
    expect(screen.getByText(/· 1:0\d/)).toBeInTheDocument()
    expect(document.querySelector('.fp-dots')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Writing…' })).toBeDisabled()
  })
})

describe("Coach's view: the week (0.12.2 RWR-05)", () => {
  it('says when the review was written, in Bangkok time, beside the next review day', async () => {
    stub(state({ latest: { ...review(3, '2026-12-08', '2026-12-14', TEXT), created_at: '2026-12-15T02:12:00+00:00' } }))
    wrap(<CoachViewCard />)
    const meta = await screen.findByTestId('review-meta')
    expect(meta).toHaveTextContent('Written Tue, Dec 15 · 9:12 AM.')
    expect(meta).toHaveTextContent('Next one on Sun, Dec 13')
  })

  it('shows "Running…" while a review is being written, and a failed last try', async () => {
    stub(state({ running: true }))
    wrap(<CoachViewCard />)
    expect(await screen.findByTestId('review-status')).toHaveTextContent('Writing a review of the last 7 days…')
    cleanup()
    stub(state({ last_status: 'failed', last_run_at: '2026-12-14T03:00:00+00:00' }))
    wrap(<CoachViewCard />)
    expect(await screen.findByTestId('review-status')).toHaveTextContent("The last try, Mon, Dec 14 · 10:00 AM, didn't finish.")
  })

  it('shows the latest review with its dates, the next-week line and previous weeks on demand', async () => {
    stub(state())
    wrap(<CoachViewCard />)
    expect(await screen.findByText('A steadier week.')).toBeInTheDocument()
    expect(screen.getByText('Week of Dec 6 – Dec 12')).toBeInTheDocument()
    expect(screen.getByText('Next week: keep the earlier bedtime')).toHaveClass('font-semibold')
    expect(screen.queryByText('Older week.')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Previous weeks (1)' }))
    expect(screen.getByText('Older week.')).toBeInTheDocument()
  })

  it('Run now shows Writing… while the coach writes', async () => {
    const calls = stub(state())
    wrap(<CoachViewCard />)
    fireEvent.click(await screen.findByRole('button', { name: 'Run now' }))
    expect(await screen.findByRole('button', { name: 'Writing…' })).toBeDisabled()
    expect(calls.some((c) => c.url === '/api/coach/weekly/run' && c.init?.method === 'POST')).toBe(true)
  })

  it('has an empty state that names the review day, and Discuss in chat prefills the review', async () => {
    stub(state({ latest: null, previous: [] }))
    wrap(<CoachViewCard />)
    expect(await screen.findByText('No weekly review yet.')).toBeInTheDocument()
    expect(screen.getByText(/every Sunday morning/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Write one now' })).toBeEnabled()
  })

  it('Discuss in chat puts the review in the message box', async () => {
    stub(state())
    const prefill = wrap(<CoachViewCard />)
    fireEvent.click(await screen.findByRole('button', { name: 'Discuss in chat' }))
    expect(prefill).toHaveBeenCalledWith(expect.stringContaining('my weekly review (Dec 6 – Dec 12)'))
  })

  it('disables Run now after three runs today', async () => {
    stub(state({ manual_runs_left: 0 }))
    wrap(<CoachViewCard />)
    // WhyDisabled keeps it focusable and explains why (aria-disabled + a tooltip)
    expect(await screen.findByRole('button', { name: 'Run now' })).toHaveAttribute('aria-disabled', 'true')
  })
})

describe('Today line (RWR-06)', () => {
  it('shows on the review day once that week is written, and not otherwise', async () => {
    stub(state())
    wrap(<WeeklyReadyLine />)
    expect(await screen.findByTestId('weekly-ready')).toHaveTextContent('Your weekly review is ready.')
  })

  it('stays away on other days', async () => {
    const calls = stub(state({ is_review_day: false, next_review_day: '2026-12-20' }))
    wrap(<WeeklyReadyLine />)
    await waitFor(() => expect(calls.length).toBeGreaterThan(0))
    expect(screen.queryByTestId('weekly-ready')).toBeNull()
  })

  it('stays away on the review day before it is written', async () => {
    const calls = stub(state({ latest: review(2, '2026-11-29', '2026-12-05', 'Older') }))
    wrap(<WeeklyReadyLine />)
    await waitFor(() => expect(calls.length).toBeGreaterThan(0))
    expect(screen.queryByTestId('weekly-ready')).toBeNull()
  })
})

describe('Settings -> Coach -> Weekly review (RWR-07)', () => {
  const Switch = ({ on, onToggle, labelId }: { labelId: string; helpId: string; on: boolean; disabled: boolean; why: string | null; onToggle: () => void }) => (
    <button type="button" role="switch" aria-checked={on} aria-labelledby={labelId} onClick={onToggle} />
  )

  it('turns the automatic review off and picks a review day', async () => {
    const calls = stub(state())
    wrap(<WeeklyReviewSettings Switch={Switch} />)
    const sw = await screen.findByRole('switch', { name: 'Weekly review' })
    expect(screen.getByText('Next on Sun, Dec 13')).toBeInTheDocument()
    fireEvent.click(sw)
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Weekly review' })).toHaveAttribute('aria-checked', 'false'))
    expect(screen.getByText('Automatic reviews are off')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Review day'), { target: { value: '3' } })
    await waitFor(() => expect(calls.some((c) => c.url === '/api/coach/weekly/settings' && c.init?.body === '{"day":3}')).toBe(true))
  })
})

describe("Coach's view: across weeks (R4-22, merged in 0.12.2)", () => {
  it('shows the latest saved pattern with its date and source, and the 30-day tries tally', async () => {
    stub(state(), undefined, [
      note({ id: 3, kind: 'insight', note: 'Your HRV runs higher in weeks with 3+ workouts.', for_date: '2026-12-06', source: 'chat' }),
      note({ id: 2, kind: 'insight', note: 'Older pattern.', for_date: '2026-11-20' }),
      note({ id: 4, kind: 'try', status: 'done' }),
      note({ id: 5, kind: 'try', status: 'skipped' }),
    ])
    wrap(<CoachViewCard />)
    expect(await screen.findByText('Your HRV runs higher in weeks with 3+ workouts.')).toBeInTheDocument()
    expect(screen.queryByText('Older pattern.')).toBeNull()
    expect(screen.getByText(/from the dashboard chat/)).toBeInTheDocument()
    expect(screen.getByText('1 done · 1 skipped · 0 no answer')).toBeInTheDocument()
    expect(screen.getByText('A steadier week.')).toBeInTheDocument() // one card holds both
  })

  it('says how a pattern gets saved when there is none, and when there are no tries', async () => {
    stub(state())
    wrap(<CoachViewCard />)
    expect(await screen.findByText(/None saved yet/)).toBeInTheDocument()
    expect(screen.getByText(/No tries in the last 30 days yet/)).toBeInTheDocument()
  })

  it('says so when the notes cannot be loaded', async () => {
    stub(state(), undefined, null)
    wrap(<CoachViewCard />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn't load/)
  })

  it('on a server without the automatic review, offers the chat review instead', async () => {
    stub(null, undefined, [note({ id: 3, kind: 'insight', note: 'A kept pattern.' })])
    const prefill = wrap(<CoachViewCard />)
    expect(await screen.findByText('A kept pattern.')).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: 'Ask the coach for a weekly review' }))
    expect(prefill).toHaveBeenCalledWith('Do my weekly review')
    expect(screen.queryByRole('button', { name: 'Run now' })).toBeNull()
  })
})

describe('summarizeTries', () => {
  it('counts done, skipped and no-answer tries from the last 30 days only', () => {
    const s = summarizeTries([
      note({ id: 1, kind: 'try', status: 'done' }),
      note({ id: 2, kind: 'try', status: 'done', for_date: daysAgo(29) }),
      note({ id: 3, kind: 'try', status: 'skipped' }),
      note({ id: 4, kind: 'try', status: 'open', expired: true, for_date: daysAgo(12) }),
      note({ id: 5, kind: 'try', status: 'open' }), // still open: not counted
      note({ id: 6, kind: 'try', status: 'done', for_date: daysAgo(45) }), // too old
      note({ id: 7, kind: 'note' }),
    ])
    expect(s).toEqual({ done: 2, skipped: 1, noAnswer: 1 })
  })
})
