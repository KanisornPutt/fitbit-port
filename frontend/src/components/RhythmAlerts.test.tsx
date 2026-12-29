import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RhythmAlert } from '../lib/api'
import { RhythmAlertBanner, RhythmAlertsCard } from './RhythmAlerts'

const alert = (day: string): RhythmAlert => ({ id: `${day}T19:10:00+00:00`, start: `${day}T02:10:00+07:00`, end: `${day}T05:40:00+07:00`, seen: false })
const show = (node: ReactNode, client = new QueryClient()) => render(<QueryClientProvider client={client}>{node}</QueryClientProvider>)

afterEach(() => vi.unstubAllGlobals())

describe('Irregular rhythm alerts', () => {
  it('says when, that it is not a diagnosis, and to see a doctor', () => {
    show(<RhythmAlertBanner alerts={[alert('2026-12-02')]} />)
    const banner = screen.getByRole('region', { name: 'Irregular rhythm alert from Google' })
    expect(banner).toHaveTextContent(/2.*02:10–05:40/)
    expect(banner).toHaveTextContent("It isn't a diagnosis. Show it to a doctor, even if you feel fine.")
    expect(banner).toHaveTextContent('Get emergency care now')
  })

  it('shows nothing without an unread alert, or from an older server', () => {
    show(<><RhythmAlertBanner alerts={[]} /><RhythmAlertBanner alerts={undefined} /><RhythmAlertsCard rhythm={undefined} /><RhythmAlertsCard rhythm={{ alerts: [], status: null }} /></>)
    expect(screen.queryByText(/rhythm/i)).toBeNull()
  })

  it('"Got it" sends the alerts on screen and keeps any that came in since', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ unseen: [alert('2026-12-09')] }) })
    vi.stubGlobal('fetch', fetchMock)
    const client = new QueryClient()
    client.setQueryData(['summary'], { rhythm_alerts: [alert('2026-12-02')] })
    show(<RhythmAlertBanner alerts={[alert('2026-12-02')]} />, client)
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }))
    await vi.waitFor(() => expect(client.getQueryData(['summary'])).toEqual({ rhythm_alerts: [alert('2026-12-09')] }))
    expect(fetchMock.mock.calls[0][0]).toBe('/api/rhythm-alerts/seen')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ ids: [alert('2026-12-02').id] })
  })

  it('stays and says so when "Got it" could not be saved', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }))
    show(<RhythmAlertBanner alerts={[alert('2026-12-02')]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }))
    expect(await screen.findByRole('alert')).toHaveTextContent("That didn't save. Try again.")
    expect(screen.getByTestId('rhythm-banner')).toBeInTheDocument()
  })

  it('Vitals tells "none" apart from "off", and lists the alerts', () => {
    const { rerender } = show(<RhythmAlertsCard rhythm={{ alerts: [], status: { on: true, checked_until: null } }} />)
    const again = (node: ReactNode) => rerender(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>)
    expect(screen.getByText(/No alerts\./)).toHaveTextContent("doesn't rule out a heart problem")
    again(<RhythmAlertsCard rhythm={{ alerts: [], status: { on: false, checked_until: null } }} />)
    expect(screen.getByText(/Alerts are off, so Google isn't checking/)).toBeInTheDocument()
    again(<RhythmAlertsCard rhythm={{ alerts: [alert('2026-12-09'), alert('2026-12-02')], status: null }} />)
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByText(/Show these to a doctor/)).toBeInTheDocument()
  })
})
