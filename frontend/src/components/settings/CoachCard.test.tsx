import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CoachSettings } from '../../lib/api'
import { CoachCard, digestLine } from './CoachCard'

const base: CoachSettings = {
  digest_enabled: true,
  coach_enabled: true,
  digest_model: 'sonnet',
  page_notes_enabled: true,
  digest: { last_run_at: null, last_status: null, today_note_id: null },
}

function setup(initial: CoachSettings) {
  let current = initial
  const fetchMock = vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    if (url !== '/api/coach/settings') return { ok: false, status: 404, json: async () => ({}) }
    if (init?.method === 'PUT') current = { ...current, ...JSON.parse(init.body ?? '{}') }
    return { ok: true, json: async () => current }
  })
  vi.stubGlobal('fetch', fetchMock)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <CoachCard />
    </QueryClientProvider>,
  )
  return fetchMock
}

afterEach(() => vi.unstubAllGlobals())

describe('CoachCard', () => {
  it('shows the switch on and the waiting line', async () => {
    setup(base)
    const sw = await screen.findByRole('switch', { name: 'Morning digest' })
    expect(sw).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByText("Waiting for last night's sleep to sync")).toBeInTheDocument()
    expect(screen.getByText(/About one call a day/)).toBeInTheDocument()
  })

  it('shows when it was written today', async () => {
    const ran = new Date()
    setup({ ...base, digest: { last_run_at: ran.toISOString(), last_status: 'ok', today_note_id: 4 } })
    expect(await screen.findByText(/^Written today at /)).toBeInTheDocument()
  })

  it('shows the off state', async () => {
    setup({ ...base, digest_enabled: false })
    expect(await screen.findByText('Off')).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Morning digest' })).toHaveAttribute('aria-checked', 'false')
  })

  it('disables the switch when the coach is disabled on the server', async () => {
    setup({ ...base, coach_enabled: false })
    expect(await screen.findAllByText('Coach is disabled on this server')).toHaveLength(2)
    for (const el of [
      screen.getByRole('switch', { name: 'Morning digest' }),
      screen.getByRole('switch', { name: 'Page notes' }),
      screen.getByRole('radio', { name: 'Opus' }),
    ]) {
      expect(el).toHaveAttribute('aria-disabled', 'true')
      expect(el).toHaveAccessibleDescription(/The coach is turned off on this server\./)
    }
  })

  it('toggling calls PUT and updates', async () => {
    const fetchMock = setup(base)
    fireEvent.click(await screen.findByRole('switch', { name: 'Morning digest' }))
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Morning digest' })).toHaveAttribute('aria-checked', 'false'))
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/coach/settings',
      expect.objectContaining({ method: 'PUT', body: JSON.stringify({ digest_enabled: false }) }),
    )
    expect(screen.getByText('Off')).toBeInTheDocument()
  })

  it('picks the digest model (Sonnet by default, Opus allowed)', async () => {
    const fetchMock = setup(base)
    expect(await screen.findByRole('radio', { name: 'Sonnet' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('radio', { name: 'Opus' })).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(screen.getByRole('radio', { name: 'Opus' }))
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Opus' })).toHaveAttribute('aria-checked', 'true'))
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/coach/settings',
      expect.objectContaining({ method: 'PUT', body: JSON.stringify({ digest_model: 'opus' }) }),
    )
    expect(screen.getByRole('radio', { name: 'Sonnet' })).toHaveAttribute('aria-checked', 'false')
  })

  it('page notes switch is on by default and turns off with a PUT', async () => {
    const fetchMock = setup(base)
    const sw = await screen.findByRole('switch', { name: 'Page notes' })
    expect(sw).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(sw)
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Page notes' })).toHaveAttribute('aria-checked', 'false'))
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/coach/settings',
      expect.objectContaining({ method: 'PUT', body: JSON.stringify({ page_notes_enabled: false }) }),
    )
    // the digest switch is untouched
    expect(screen.getByRole('switch', { name: 'Morning digest' })).toHaveAttribute('aria-checked', 'true')
  })

  it('says when today\'s try failed', () => {
    const now = new Date()
    const line = digestLine({ ...base, digest: { last_run_at: now.toISOString(), last_status: 'failed', today_note_id: null } }, now)
    expect(line).toMatch(/tries again after the next sync/)
  })
})
