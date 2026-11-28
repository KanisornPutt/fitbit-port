import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { JournalForm } from './JournalForm'

function renderForm() {
  const client = new QueryClient()
  render(
    <QueryClientProvider client={client}>
      <JournalForm />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({}),
    }),
  )
})

describe('JournalForm', () => {
  it('disables submit until a felt rating is picked', () => {
    renderForm()

    const submit = screen.getByRole('button', { name: /save entry/i })
    expect(submit).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: '4' }))
    expect(submit).not.toBeDisabled()
  })

  it('submits the entry with the chosen felt rating', async () => {
    renderForm()

    fireEvent.click(screen.getByRole('button', { name: '3' }))
    fireEvent.click(screen.getByRole('button', { name: /save entry/i }))

    await screen.findByText(/saved/i)

    expect(fetch).toHaveBeenCalledWith(
      '/api/journal',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"felt_rating":3'),
      }),
    )
  })

  it('toggles mood tags and submits the selected set', async () => {
    renderForm()

    fireEvent.click(screen.getByRole('button', { name: '4' }))
    fireEvent.click(screen.getByRole('button', { name: 'calm' }))
    fireEvent.click(screen.getByRole('button', { name: 'anxious' }))
    fireEvent.click(screen.getByRole('button', { name: /save entry/i }))

    await screen.findByText(/saved/i)

    expect(fetch).toHaveBeenCalledWith(
      '/api/journal',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"mood_tags":["calm","anxious"]'),
      }),
    )
  })

  it('deselecting a mood tag removes it from the submitted set', async () => {
    renderForm()

    fireEvent.click(screen.getByRole('button', { name: '4' }))
    fireEvent.click(screen.getByRole('button', { name: 'calm' }))
    fireEvent.click(screen.getByRole('button', { name: 'calm' }))
    fireEvent.click(screen.getByRole('button', { name: /save entry/i }))

    await screen.findByText(/saved/i)

    expect(fetch).toHaveBeenCalledWith(
      '/api/journal',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"mood_tags":[]'),
      }),
    )
  })
})
