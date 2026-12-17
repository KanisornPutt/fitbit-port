import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CountUp, MotionPage } from '../components/Motion'
import { Card } from '../components/ui'
import {
  BREATHE_MS,
  ENTER_MS,
  ENTRANCE_WINDOW_MS,
  MAX_STAGGERED,
  STAGGER_MS,
  applyMotionTokens,
  createPageMotion,
  hasSeenPage,
  resetSeenPages,
} from './motion'

function mockReducedMotion(reduced: boolean) {
  vi.stubGlobal(
    'matchMedia',
    (q: string) =>
      ({
        matches: reduced && q.includes('reduce'),
        media: q,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  resetSeenPages()
})

describe('applyMotionTokens', () => {
  it('publishes the breathe loop for the waiting states', () => {
    const root = document.createElement('div')
    applyMotionTokens(root)
    expect(BREATHE_MS).toBe(1600)
    expect(root.style.getPropertyValue('--fp-breathe-ms')).toBe('1600ms')
  })
})

describe('createPageMotion', () => {
  it('puts the first card at 0, the rest from 60% of the hero, STAGGER_MS apart, capped', () => {
    const t = 1000
    const page = createPageMotion(true, false, () => t)
    const delays = Array.from({ length: MAX_STAGGERED + 3 }, (_, i) => page.claim(`c${i}`).delay)
    const first = Math.round(ENTER_MS * 0.6)
    expect(delays[0]).toBe(0)
    expect(delays[1]).toBe(first)
    expect(delays[2]).toBe(first + STAGGER_MS)
    // cards past the cap enter with the last staggered one
    expect(delays[MAX_STAGGERED + 2]).toBe(delays[MAX_STAGGERED])
  })

  it('is idempotent per id (StrictMode renders twice)', () => {
    const page = createPageMotion(true, false, () => 0)
    const a = page.claim('a')
    expect(page.claim('a')).toBe(a)
    expect(page.claim('b').delay).toBe(Math.round(ENTER_MS * 0.6))
  })

  it('never animates on a revisit or under reduced motion', () => {
    expect(createPageMotion(false, false).claim('a').animate).toBe(false)
    expect(createPageMotion(true, true).claim('a').animate).toBe(false)
  })

  it('renders cards that mount after the entrance window final', () => {
    let t = 0
    const page = createPageMotion(true, false, () => t)
    expect(page.claim('a').animate).toBe(true)
    t = ENTRANCE_WINDOW_MS + 1
    expect(page.claim('late').animate).toBe(false)
  })
})

describe('MotionPage', () => {
  it('animates cards on the first view only', () => {
    mockReducedMotion(false)
    const { unmount } = render(
      <MotionPage id="/x">
        <Card>first</Card>
      </MotionPage>,
    )
    expect(screen.getByText('first')).toHaveClass('fp-enter')
    expect(hasSeenPage('/x')).toBe(true)
    unmount()
    render(
      <MotionPage id="/x">
        <Card>again</Card>
      </MotionPage>,
    )
    expect(screen.getByText('again')).not.toHaveClass('fp-enter')
  })

  it('starts nothing under reduced motion', () => {
    mockReducedMotion(true)
    render(
      <MotionPage id="/y">
        <Card>
          <CountUp value={6844} format={(n) => Math.round(n).toLocaleString('en-US')} />
        </Card>
      </MotionPage>,
    )
    expect(document.querySelector('.fp-enter')).toBeNull()
    expect(screen.getByText('6,844')).toBeInTheDocument()
  })
})

describe('CountUp', () => {
  it('counts up on first view and ends on the exact formatted value', async () => {
    mockReducedMotion(false)
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] })
    try {
      render(
        <MotionPage id="/z">
          <Card>
            <CountUp value={404} format={(n) => `${Math.floor(Math.round(n) / 60)}h ${Math.round(n) % 60}m`} />
          </Card>
        </MotionPage>,
      )
      // while counting, the final value holds the width (transparent) and is what screen readers get
      expect(screen.getByText('6h 44m')).toHaveClass('opacity-0')
      await act(async () => {
        vi.advanceTimersByTime(2000)
      })
      expect(screen.getByText('6h 44m')).not.toHaveClass('opacity-0')
      expect(screen.getAllByText('6h 44m')).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
