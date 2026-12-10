import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { InfoTip } from './InfoTip'

const rect = (left: number, right: number) =>
  ({ left, right, top: 0, bottom: 0, width: right - left, height: 0, x: left, y: 0, toJSON: () => ({}) }) as DOMRect

/** Card spans 100..600; the tooltip is 200 wide and sits at `iconLeft` (left-aligned)
    or ends at `iconRight` when it was moved to the right edge. */
function setup(iconLeft: number, align: 'start' | 'end' = 'start') {
  const iconRight = iconLeft + 24
  const view = render(
    <section data-testid="card">
      <InfoTip label="Details" align={align}>
        Some tip text
      </InfoTip>
    </section>,
  )
  const tip = screen.getByRole('tooltip')
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.tagName === 'SECTION') return rect(100, 600)
    if (this === tip) {
      const rightAligned = tip.style.right === '0px'
      const leftAligned = tip.style.left === '0px'
      const byRight = align === 'end' ? !leftAligned : rightAligned
      return byRight ? rect(iconRight - 200, iconRight) : rect(iconLeft, iconLeft + 200)
    }
    return rect(0, 0)
  })
  Object.defineProperty(document.documentElement, 'clientWidth', { value: 1000, configurable: true })
  fireEvent.focus(screen.getByRole('button', { name: 'Details' }))
  return { view, tip }
}

describe('InfoTip edge placement', () => {
  afterEach(() => vi.restoreAllMocks())

  it('stays left-aligned when it fits inside the card', () => {
    const { tip } = setup(200)
    expect(tip.style.right).toBe('')
    expect(tip.style.transform).toBe('')
  })

  it('lines up with the icon right edge when it would cross the card right edge', () => {
    const { tip } = setup(500)
    expect(tip.style.right).toBe('0px')
    expect(tip.style.left).toBe('auto')
    expect(tip.style.transform).toBe('')
  })

  it('an end-aligned tip near the card left edge flips to the icon left edge', () => {
    const { tip } = setup(110, 'end')
    expect(tip.style.left).toBe('0px')
    expect(tip.style.transform).toBe('')
  })

  it('is described by the tooltip for screen readers', () => {
    setup(200)
    expect(screen.getByRole('button', { name: 'Details' })).toHaveAccessibleDescription('Some tip text')
  })

  it('wraps its text even inside a nowrap row, so the text stays in the box', () => {
    render(
      <span className="whitespace-nowrap">
        <InfoTip label="Wrap">A long tooltip sentence that must wrap inside its box.</InfoTip>
      </span>,
    )
    const tip = screen.getByRole('tooltip', { hidden: true })
    expect(tip.className).toMatch(/\bwhitespace-normal\b/)
    expect(tip.className).toMatch(/\bbreak-words\b/)
  })
})
