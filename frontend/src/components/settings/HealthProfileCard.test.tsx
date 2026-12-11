import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HealthProfile } from '../../lib/api'
import { HealthProfileCard, ageGroupLine, ageOn } from './HealthProfileCard'

const base: HealthProfile = {
  birth_date: null,
  age: null,
  age_group: 'adult',
  age_group_source: 'default',
  height: { value: 172, date: '2026-12-01' },
  weight: null,
}

function setup(profile: HealthProfile, put: { ok: boolean; body?: unknown } = { ok: true }) {
  const fetchMock = vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    if (url === '/api/profile' && init?.method === 'PUT') {
      const bd = JSON.parse(init.body!).birth_date
      return put.ok
        ? { ok: true, json: async () => ({ ...profile, birth_date: bd, age_group_source: bd ? 'birth_date' : 'default' }) }
        : { ok: false, status: 422, json: async () => put.body ?? {} }
    }
    if (url === '/api/profile') return { ok: true, json: async () => profile }
    return { ok: false, status: 404, json: async () => ({}) }
  })
  vi.stubGlobal('fetch', fetchMock)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <HealthProfileCard />
    </QueryClientProvider>,
  )
  return fetchMock
}

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 12, 10, 0) }))
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('age helpers', () => {
  it('counts whole years, birthday included', () => {
    expect(ageOn('1990-12-12', '2026-12-12')).toBe(36)
    expect(ageOn('1990-12-13', '2026-12-12')).toBe(35)
  })
  it('words each age group, the default and the future', () => {
    expect(ageGroupLine('', '2026-12-12')).toBe('Not set · using adult (26–64) standards')
    expect(ageGroupLine('2005-01-01', '2026-12-12')).toBe('Age 21 · Young adult (18–25) standards')
    expect(ageGroupLine('1990-01-01', '2026-12-12')).toBe('Age 36 · Adult (26–64) standards')
    expect(ageGroupLine('1950-01-01', '2026-12-12')).toBe('Age 76 · Older adult (65+) standards')
    expect(ageGroupLine('2030-01-01', '2026-12-12')).toMatch(/future/)
  })
})

describe('HealthProfileCard', () => {
  it('shows height and weight read-only from Fitbit, with a dash when absent, and says sex is not asked', async () => {
    setup(base)
    expect(await screen.findByText('172 cm')).toBeInTheDocument()
    expect(screen.getByText('not in Fitbit')).toBeInTheDocument()
    expect(screen.getByText(/sex isn't asked/i)).toBeInTheDocument()
    expect(screen.getByTestId('age-line')).toHaveTextContent('Not set · using adult (26–64) standards')
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  it('previews the age group as you type and saves the birth date', async () => {
    const m = setup(base)
    const input = (await screen.findByLabelText('Birth date')) as HTMLInputElement
    await waitFor(() => expect(input).not.toBeDisabled())
    fireEvent.change(input, { target: { value: '1950-05-05' } })
    expect(screen.getByTestId('age-line')).toHaveTextContent('Age 76 · Older adult (65+) standards')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Saved')
    expect(m).toHaveBeenCalledWith('/api/profile', expect.objectContaining({ method: 'PUT', body: JSON.stringify({ birth_date: '1950-05-05' }) }))
  })

  it('clears the birth date by saving null', async () => {
    const m = setup({ ...base, birth_date: '1990-01-01', age: 36, age_group_source: 'birth_date' })
    const input = (await screen.findByLabelText('Birth date')) as HTMLInputElement
    await waitFor(() => expect(input.value).toBe('1990-01-01'))
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(m).toHaveBeenCalledWith('/api/profile', expect.objectContaining({ body: JSON.stringify({ birth_date: null }) })))
  })

  it("shows the server's reason when saving fails", async () => {
    setup(base, { ok: false, body: { detail: 'Birth date cannot be in the future' } })
    const input = (await screen.findByLabelText('Birth date')) as HTMLInputElement
    await waitFor(() => expect(input).not.toBeDisabled())
    fireEvent.change(input, { target: { value: '1990-01-01' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Birth date cannot be in the future')
  })

  it('does not break when the profile API is unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <HealthProfileCard />
      </QueryClientProvider>,
    )
    expect(await screen.findByText(/couldn't load your profile/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  })
})
