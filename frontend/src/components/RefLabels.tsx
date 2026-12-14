/* Goal / average labels at the right end of their lines (option A, 2026-12-14).
   Every chart keeps a strip on the right (REF_GUTTER) when it is wide enough, and names its
   reference lines there: a short name ("goal", "avg") over the value ("7h", "6h 32m"). The
   labels never sit on the bars, and two close lines push their labels apart, joined to their
   line by a short tick. Narrower charts (phones) list the lines in the legend instead. */

export const REF_GUTTER = 84
/** Below this chart width there is no strip: the legend names the lines. */
export const REF_GUTTER_MIN_WIDTH = 360

export type RefLabel = {
  /** Pixel y of the line. */
  y: number
  name: string
  value: string
  kind: 'goal' | 'avg'
}

const GAP = 28 // one two-line label is about 26px tall

/** Label centres, top to bottom, at least GAP apart and inside [top, bottom]. */
export function spreadLabels(ys: number[], top: number, bottom: number, gap = GAP): number[] {
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y)
  const out = order.map((o) => o.y)
  for (let k = 1; k < out.length; k++) {
    if (out[k] - out[k - 1] < gap) {
      const mid = (out[k] + out[k - 1]) / 2
      out[k - 1] = mid - gap / 2
      out[k] = mid + gap / 2
      for (let j = k - 1; j > 0 && out[j] - out[j - 1] < gap; j--) out[j - 1] = out[j] - gap
    }
  }
  const lo = top + gap / 2 - 4
  const hi = bottom - gap / 2 + 4
  const shift = out.length ? Math.max(0, lo - out[0]) - Math.max(0, out[out.length - 1] - hi) : 0
  const result: number[] = []
  order.forEach((o, k) => {
    result[o.i] = out[k] + shift
  })
  return result
}

const COLOR = { goal: 'var(--ink-text)', avg: 'var(--fg-muted)' }

/** Draw the labels. `x` is where the lines end (the strip starts 6px to its right). */
export function RefLabels({ x, labels, top, bottom }: { x: number; labels: RefLabel[]; top: number; bottom: number }) {
  const at = spreadLabels(
    labels.map((l) => l.y),
    top,
    bottom,
  )
  return (
    <g data-testid="ref-labels" aria-hidden="true">
      {labels.map((l, i) => (
        <g key={l.name}>
          <polyline
            points={`${x},${l.y} ${x + 4},${l.y} ${x + 4},${at[i]} ${x + 6},${at[i]}`}
            fill="none"
            stroke={COLOR[l.kind]}
            strokeWidth={l.kind === 'goal' ? 1.5 : 1}
          />
          <text x={x + 9} y={at[i] - 2} fontSize={12} fill={COLOR[l.kind]} fontWeight={l.kind === 'goal' ? 600 : 400}>
            {l.name}
          </text>
          <text x={x + 9} y={at[i] + 12} fontSize={13} fill={l.kind === 'goal' ? 'var(--ink-text)' : 'var(--fg)'} fontWeight={700} style={{ fontVariantNumeric: 'tabular-nums' }}>
            {l.value}
          </text>
        </g>
      ))}
    </g>
  )
}
