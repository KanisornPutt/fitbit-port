/* Test-only helpers: the vocabulary as the API contract defines it (a stand-in
   for GET /api/journal/options) and a fetch stub that records POSTs. Not
   imported by app code. */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { type RenderOptions, render } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router'
import { vi } from 'vitest'
import type { JournalEntry, JournalOptions } from '../../lib/api'
import { ThemeProvider } from '../../lib/theme'

export const TEST_OPTIONS: JournalOptions = {
  moods: [
    { value: 1, label: 'Unpleasant' },
    { value: 2, label: 'Mildly unpleasant' },
    { value: 3, label: 'Neutral' },
    { value: 4, label: 'Mildly pleasant' },
    { value: 5, label: 'Pleasant' },
  ],
  mood_tags: {
    pleasant: ['content', 'calm', 'grateful', 'energized', 'happy', 'relaxed', 'hopeful', 'proud', 'confident', 'focused', 'motivated', 'peaceful'],
    unpleasant: ['anxious', 'stressed', 'tired', 'irritable', 'overwhelmed', 'sad', 'lonely', 'frustrated', 'worried', 'restless', 'bored', 'drained'],
  },
  factors: [
    ['health', 'Health'],
    ['sleep', 'Sleep'],
    ['fitness', 'Fitness'],
    ['food_drink', 'Food & drink'],
    ['work', 'Work'],
    ['money', 'Money'],
    ['partner', 'Partner'],
    ['family', 'Family'],
    ['friends', 'Friends'],
    ['social_life', 'Social life'],
    ['self_care', 'Self-care'],
    ['hobbies', 'Hobbies'],
    ['weather', 'Weather'],
    ['travel', 'Travel'],
  ].map(([id, label]) => ({ id, label })),
  habits: [
    ['caffeine', 'Caffeine'],
    ['alcohol', 'Alcohol'],
    ['late_meal', 'Late meal'],
    ['stress', 'Stress'],
    ['gym', 'Gym'],
  ].map(([id, label]) => ({ id, label })),
}

export function entry(over: Partial<JournalEntry> & { date: string }): JournalEntry {
  return {
    felt_rating: 4,
    caffeine: false,
    alcohol: false,
    late_meal: false,
    stress: false,
    gym: false,
    note: '',
    mood_tags: [],
    factors: [],
    ...over,
  }
}

/** Stubs fetch. `entries` answers GET /api/journal; POSTs are recorded and echoed back. */
export function mockJournalApi({
  entries = [],
  options = TEST_OPTIONS as JournalOptions | null,
  extra = {},
}: { entries?: JournalEntry[]; options?: JournalOptions | null; extra?: Record<string, unknown> } = {}) {
  const posts: Record<string, unknown>[] = []
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    const json = (body: unknown, ok = true) => Promise.resolve({ ok, json: () => Promise.resolve(body) })
    if (url.startsWith('/api/journal/options')) return options ? json(options) : json({}, false)
    if (url.startsWith('/api/journal')) {
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body))
        posts.push(body)
        return json(body)
      }
      const range = /start=([\d-]+)&end=([\d-]+)/.exec(url)
      const list = range ? entries.filter((e) => e.date >= range[1] && e.date <= range[2]) : entries
      return json({ entries: list })
    }
    const key = Object.keys(extra).find((r) => url.startsWith(r))
    return key ? json(extra[key]) : json({}, false)
  })
  vi.stubGlobal('fetch', fetchMock)
  return { posts, fetchMock }
}

export function renderWithProviders(ui: ReactElement, opts?: RenderOptions) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <MemoryRouter>{ui}</MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
    opts,
  )
}
