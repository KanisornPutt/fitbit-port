/* Two zones inside a Settings card (UX-01): label and help text on the left, the controls on the
   right. It is a container query on the card (every card is an @container), so the zones only
   appear when the card itself is wide. Narrower, both wrappers are `display: contents`, so the
   children flow exactly as the phone layout always had them. */

import type { HTMLAttributes, ReactNode } from 'react'

const ROOT = '@[640px]:grid @[640px]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] @[640px]:items-start @[640px]:gap-x-10'
const RULE = '@[640px]:mt-5 @[640px]:border-t @[640px]:border-border @[640px]:pt-5'
const FIRST = '@[640px]:mt-0 @[640px]:border-t-0 @[640px]:pt-0'
const ZONE = 'contents @[640px]:grid @[640px]:min-w-0 @[640px]:content-start @[640px]:gap-3 @[640px]:*:m-0!'

export function ZoneRow({
  left,
  right,
  first = false,
  as: Tag = 'div',
  className = '',
  leftClassName = '',
  rightClassName = '',
  ...rest
}: {
  as?: 'div' | 'section'
  left: ReactNode
  right?: ReactNode
  /** First row of a card: no rule above it where the zones show. */
  first?: boolean
  /** Spacing / layout of the row when stacked (the phone layout). */
  className?: string
  leftClassName?: string
  rightClassName?: string
} & Omit<HTMLAttributes<HTMLDivElement>, 'className' | 'children'>) {
  return (
    <Tag data-zones="" className={`${ROOT} ${first ? FIRST : RULE} ${className}`} {...rest}>
      <div className={`${ZONE} ${leftClassName}`}>{left}</div>
      {right != null && right !== false && <div className={`${ZONE} ${rightClassName}`}>{right}</div>}
    </Tag>
  )
}

/** Put on a Card: makes it the container the zone queries measure. */
export const CARD_CONTAINER = '@container scroll-mt-6'
