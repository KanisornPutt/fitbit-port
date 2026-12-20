/* A heart-load status chip: a dot in the status colour and the status in words (colour is never the only cue). */

import type { HeartLoadStatus } from '../../lib/api'
import { STATUS_INFO } from './heartLoadModel'

export function StatusChip({ status, children, small }: { status: HeartLoadStatus; children?: React.ReactNode; small?: boolean }) {
  const info = STATUS_INFO[status]
  return (
    <span
      data-testid="hl-chip"
      data-status={status}
      className={`inline-flex items-center gap-1.5 rounded-full font-heading font-bold text-fg ${small ? 'px-2.5 py-0.5 text-xs' : 'px-3 py-1 text-sm'}`}
      style={{ background: `color-mix(in srgb, ${info.fill} 14%, var(--surface))` }}
    >
      <i aria-hidden="true" className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: info.fill }} />
      {children ?? info.label}
    </span>
  )
}
