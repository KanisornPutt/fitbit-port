/* 12px chart text (axis ticks, annotations), optionally with a surface halo. */

/** Axis/annotation text: 12px, with a surface-coloured halo so it stays
    legible where it crosses a line or band. */
export function SvgText({
  x,
  y,
  children,
  anchor = 'start',
  color = 'var(--fg-muted)',
  weight = 400,
  size = 12,
  halo = false,
}: {
  x: number
  y: number
  children: React.ReactNode
  anchor?: 'start' | 'middle' | 'end'
  color?: string
  weight?: number
  size?: number
  halo?: boolean
}) {
  return (
    <text
      x={x}
      y={y}
      textAnchor={anchor}
      fontSize={size}
      fontWeight={weight}
      fill={color}
      style={{ fontVariantNumeric: 'tabular-nums lining-nums' }}
      {...(halo ? { stroke: 'var(--surface)', strokeWidth: 3, paintOrder: 'stroke', strokeLinejoin: 'round' } : {})}
    >
      {children}
    </text>
  )
}
