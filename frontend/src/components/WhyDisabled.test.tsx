import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { WhyDisabled } from './ui'

describe('WhyDisabled', () => {
  it('marks the button aria-disabled and describes why', () => {
    render(
      <WhyDisabled reason="Type a path first.">
        <button type="button">Go</button>
      </WhyDisabled>,
    )
    const btn = screen.getByRole('button', { name: 'Go' })
    expect(btn).toHaveAttribute('aria-disabled', 'true')
    expect(btn).not.toBeDisabled()
    expect(btn).toHaveAccessibleDescription('Type a path first.')
    expect(screen.getByRole('tooltip')).toHaveTextContent('Type a path first.')
  })

  it('ignores clicks and never submits a form', () => {
    const onClick = vi.fn()
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault())
    render(
      <form onSubmit={onSubmit}>
        <WhyDisabled reason="Not yet.">
          <button type="submit" onClick={onClick}>
            Send
          </button>
        </WhyDisabled>
      </form>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(onClick).not.toHaveBeenCalled()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('leaves the button untouched when there is no reason', () => {
    const onClick = vi.fn()
    for (const reason of [null, undefined, false, ''] as const) {
      const { unmount } = render(
        <WhyDisabled reason={reason}>
          <button type="button" onClick={onClick}>
            Go
          </button>
        </WhyDisabled>,
      )
      const btn = screen.getByRole('button', { name: 'Go' })
      expect(btn).not.toHaveAttribute('aria-disabled')
      expect(btn).not.toHaveAttribute('aria-describedby')
      expect(screen.queryByRole('tooltip')).toBeNull()
      fireEvent.click(btn)
      unmount()
    }
    expect(onClick).toHaveBeenCalledTimes(4)
  })

  it('keeps the existing description and can keep the button onClick', () => {
    const onClick = vi.fn()
    render(
      <WhyDisabled reason="Why." keepClick>
        <button type="button" aria-describedby="help" onClick={onClick}>
          Go
        </button>
      </WhyDisabled>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Go' }))
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Go' }).getAttribute('aria-describedby')).toMatch(/^help /)
  })

  it('only dims when asked to', () => {
    const { rerender } = render(
      <WhyDisabled reason="Why.">
        <button type="button">Go</button>
      </WhyDisabled>,
    )
    expect(screen.getByRole('button')).toHaveClass('aria-disabled:opacity-60')
    rerender(
      <WhyDisabled reason="Why." dim={false}>
        <button type="button">Go</button>
      </WhyDisabled>,
    )
    expect(screen.getByRole('button')).not.toHaveClass('aria-disabled:opacity-60')
  })
})
