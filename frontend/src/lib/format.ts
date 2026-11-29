/* Number formatting (design-system.md, "Formats"): thousands separators and no
   float noise ("13834.86" -> "13,835", "117.93" -> "118" or "117.9"). Durations
   live in lib/duration.ts and dates in lib/dates.ts. */

const PLACEHOLDER = '—'

/** 13834.86 -> "13,835"; formatNumber(57.04, 1) -> "57"; formatNumber(57.36, 1) -> "57.4".
    Trailing zeros are dropped; null/undefined/NaN -> "—". */
export function formatNumber(value: number | null | undefined, maxFractionDigits = 0): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return PLACEHOLDER
  const out = new Intl.NumberFormat('en-US', {
    maximumFractionDigits: maxFractionDigits,
    minimumFractionDigits: 0,
  }).format(value)
  return out === '-0' ? '0' : out
}

/** A value with its unit: formatWithUnit(61.2, 'bpm') -> "61 bpm". */
export function formatWithUnit(
  value: number | null | undefined,
  unit: string,
  maxFractionDigits = 0,
): string {
  const n = formatNumber(value, maxFractionDigits)
  return n === PLACEHOLDER ? n : `${n} ${unit}`
}

/** Signed delta with a real minus sign: 1200 -> "+1,200", -800 -> "−800". */
export function formatSigned(value: number | null | undefined, maxFractionDigits = 0): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return PLACEHOLDER
  const rounded = Number(value.toFixed(maxFractionDigits))
  if (rounded === 0) return formatNumber(0)
  return `${rounded < 0 ? '−' : '+'}${formatNumber(Math.abs(rounded), maxFractionDigits)}`
}

/** Compact for tight spots (calendar cells, axis ticks): 7500 -> "7.5k", 12000 -> "12k", 800 -> "800". */
export function formatCompact(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return PLACEHOLDER
  const abs = Math.abs(value)
  const sign = value < 0 ? '−' : ''
  if (abs >= 1_000_000) return `${sign}${formatNumber(abs / 1_000_000, 1)}M`
  if (abs >= 1000) return `${sign}${formatNumber(abs / 1000, abs >= 10_000 ? 0 : 1)}k`
  return `${sign}${formatNumber(abs)}`
}

/** "1 night" / "3 nights" — never "night(s)". */
export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${formatNumber(count)} ${count === 1 ? singular : pluralForm}`
}
