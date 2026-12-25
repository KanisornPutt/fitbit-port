import { render } from '@testing-library/react'
import { expect, it } from 'vitest'
import { Skeleton } from './Motion'
import { StorySkeleton } from './ui'

it('data placeholders pulse, in the placeholder colour (LS-05)', () => {
  const { container } = render(<><Skeleton className="h-10" /><StorySkeleton /></>)
  const blocks = container.querySelectorAll('.bg-skeleton')
  expect(blocks).toHaveLength(5)
  for (const b of blocks) expect(b).toHaveClass('fp-breathe')
})
