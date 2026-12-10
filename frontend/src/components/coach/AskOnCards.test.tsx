import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { RecoveryCard } from '../today/RecoveryCard'
import { StepsCard } from '../today/StepsCard'
import { MemoryRouter } from 'react-router'
import { ChatProvider, useChat } from './ChatProvider'
import { QueryClientProvider } from '@tanstack/react-query'
import { makeClient } from './testUtils'

const scale = { centre: 70, rest_below: 40, easy_below: 60, ready_from: 80, component_worse_below: 40, component_better_from: 80 }
const ctx = { sleepAsleepMinutes: 348, hrvLatest: 113, rhrLatest: 58, rhrFlagged: false, hrvFlagged: false }

function Pins() {
  const { pins } = useChat()
  return <pre data-testid="pins">{JSON.stringify(pins)}</pre>
}

function wrap(ui: React.ReactNode) {
  return render(
    <QueryClientProvider client={makeClient()}>
      <MemoryRouter>
        <ChatProvider>
          {ui}
          <Pins />
        </ChatProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(() => localStorage.clear())

describe('Ask about this on widgets', () => {
  it('the Recovery card pins its score and component scores', () => {
    wrap(<RecoveryCard recovery={{ scale, score: 66, subscores: { hrv: 65.4, resting_heart_rate: null, sleep: 63.5 }, valid: true, status: 'ok' }} ctx={ctx} />)
    fireEvent.click(screen.getByRole('button', { name: 'Ask about this: Recovery · 66' }))
    const [pin] = JSON.parse(screen.getByTestId('pins').textContent!)
    expect(pin).toMatchObject({ label: 'Recovery · 66', metric: 'recovery', values: { recovery_score: 66, usual_centre: 70, sleep_score: 64, hrv_score: 65 } })
    expect(pin.values).not.toHaveProperty('resting_hr_score') // missing, not 0
    expect(screen.getByRole('button', { name: /Ask about this: Recovery/ })).toHaveAttribute('aria-pressed', 'true')
  })

  it('has no Ask control while there is nothing to ask about', () => {
    wrap(<RecoveryCard recovery={undefined} ctx={ctx} />)
    expect(screen.queryByRole('button', { name: /Ask about this/ })).not.toBeInTheDocument()
  })

  it('the Steps card pins today so far and the goal', () => {
    wrap(<StepsCard stepsToday={4321} goal={9000} trend={undefined} today="2026-12-07" />)
    fireEvent.click(screen.getByRole('button', { name: /Ask about this: Steps today/ }))
    const [pin] = JSON.parse(screen.getByTestId('pins').textContent!)
    expect(pin.values).toMatchObject({ steps_so_far: 4321, goal: 9000 })
    expect(pin.range).toBe('2026-12-07')
  })
})
