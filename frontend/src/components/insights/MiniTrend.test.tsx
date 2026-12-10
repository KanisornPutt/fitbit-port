import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { MiniTrend } from './MiniTrend'

const points = [
  { date: '2026-12-01', value: 410 },
  { date: '2026-12-02', value: 520 },
]

describe('MiniTrend tooltip', () => {
  for (const kind of ['bar', 'line'] as const) {
    it(`shows value, unit and day for a ${kind} chart on hover, focus and tap`, () => {
      render(<MiniTrend points={points} start="2026-12-01" end="2026-12-02" kind={kind} color="var(--c-steps)" unit="kcal" ariaLabel="load" />)
      const pts = screen.getAllByRole('img').filter((el) => el.hasAttribute('data-tip-item'))
      expect(pts).toHaveLength(2)
      fireEvent.mouseEnter(pts[0])
      expect(screen.getByRole('tooltip')).toHaveTextContent('Tue, Dec 1410 kcal')
      fireEvent.focus(pts[1])
      expect(screen.getByRole('tooltip')).toHaveTextContent('520 kcal')
      fireEvent.pointerDown(document.body)
      expect(screen.queryByRole('tooltip')).toBeNull()
    })
  }
})
