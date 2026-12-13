import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WeeklyState } from '../../lib/api'
import { ChatContext, NO_CHAT } from '../coach/ChatProvider'
import { WeeklyReviewSettings } from '../settings/WeeklyReviewSettings'
import { WeekInReviewCard, WeeklyReadyLine } from './WeekInReviewCard'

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

function stub(initial: WeeklyState, onRun?: () => WeeklyState) {
  const calls: { url: string; init?: RequestInit }[] = []
  let current = initial
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      if (url === '/api/coach/weekly/run') current = onRun ? onRun() : { ...current, running: true }
      else if (url === '/api/coach/weekly/settings') current = { ...current, ...JSON.parse(String(init?.body)) }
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

describe('Week in review (0.12.2 RWR-05)', () => {
  it('shows the latest review with its dates, the next-week line and previous weeks on demand', async () => {
    stub(state())
    wrap(<WeekInReviewCard />)
    expect(await screen.findByText('A steadier week.')).toBeInTheDocument()
    expect(screen.getByText('Dec 6 – Dec 12')).toBeInTheDocument()
    expect(screen.getByText('Next week: keep the earlier bedtime')).toHaveClass('font-semibold')
    expect(screen.queryByText('Older week.')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Previous weeks (1)' }))
    expect(screen.getByText('Older week.')).toBeInTheDocument()
  })

  it('Run now shows Writing… while the coach writes', async () => {
    const calls = stub(state())
    wrap(<WeekInReviewCard />)
    fireEvent.click(await screen.findByRole('button', { name: 'Run now' }))
    expect(await screen.findByRole('button', { name: 'Writing…' })).toBeDisabled()
    expect(calls.some((c) => c.url === '/api/coach/weekly/run' && c.init?.method === 'POST')).toBe(true)
  })

  it('has an empty state that names the review day, and Discuss in chat prefills the review', async () => {
    stub(state({ latest: null, previous: [] }))
    wrap(<WeekInReviewCard />)
    expect(await screen.findByText('No weekly review yet.')).toBeInTheDocument()
    expect(screen.getByText(/every Sunday morning/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Write one now' })).toBeEnabled()
  })

  it('Discuss in chat puts the review in the message box', async () => {
    stub(state())
    const prefill = wrap(<WeekInReviewCard />)
    fireEvent.click(await screen.findByRole('button', { name: 'Discuss in chat' }))
    expect(prefill).toHaveBeenCalledWith(expect.stringContaining('my weekly review (Dec 6 – Dec 12)'))
  })

  it('disables Run now after three runs today', async () => {
    stub(state({ manual_runs_left: 0 }))
    wrap(<WeekInReviewCard />)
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
