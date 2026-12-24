/* Planner-page month calendar (design-system.md "History calendar", backlog
   item 3 / "Re-walk": no more 140px stretching squares). Matches the Field
   Notes mockup: bounded cells (44–84px wide, 56px tall on phones, 76px from
   768px), a date, a short label (hidden on phones), and a bar, shade or dot.
   Today is hatched "in progress". The cell logic lives in
   lib/calendarColors.ts; this component only lays it out.

   Two ways to feed it:
   - `cellFor(dateKey)` → CalendarCell (Sleep, Activity);
   - legacy `colorFor` / `labelFor` / `intensityFor` / `titleFor` (Journal). */

import type { ReactNode } from 'react'
import type { CalendarCell, DayColor, DayIntensity } from '../lib/calendarColors'
import { formatMonth, localDateKey } from '../lib/dates'
import { Icon } from './icons'

const DOT_FILL: Record<DayColor, string> = {
  green: 'bg-good',
  amber: 'bg-warn',
  red: 'bg-attention',
  neutral: 'bg-rule-strong',
  empty: 'bg-transparent',
}

const LABEL_COLOR: Record<DayColor, string> = {
  green: 'text-good-text font-semibold',
  amber: 'text-warn-text font-semibold',
  red: 'text-attention-text font-semibold',
  neutral: 'text-fg-muted',
  empty: 'text-fg-muted italic',
}

/** Background shade steps 1–5 for graded cells, mixed from the metric fill. */
const SHADE_PCT = [0, 8, 15, 24, 34, 44]

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** Inclusive [start, end] date-key range covering the given month. */
export function monthRange(month: Date): { start: string; end: string } {
  const start = new Date(month.getFullYear(), month.getMonth(), 1)
  const end = new Date(month.getFullYear(), month.getMonth() + 1, 0)
  return { start: localDateKey(start), end: localDateKey(end) }
}

export function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1)
}

export type CalendarMetric = 'sleep' | 'steps' | 'main'

const METRIC_FILL: Record<CalendarMetric, string> = {
  sleep: 'var(--c-sleep)',
  steps: 'var(--c-steps)',
  main: 'var(--main)',
}

export function MonthCalendar({
  month,
  onMonthChange,
  cellFor,
  colorFor,
  labelFor,
  intensityFor,
  titleFor,
  onDayClick,
  selectedDate,
  metric = 'main',
  subtitle,
  controls,
  legend,
  ariaLabel,
  todayKey = localDateKey(),
  markFor,
  todayBadge = false,
}: {
  month: Date
  onMonthChange: (next: Date) => void
  cellFor?: (dateKey: string) => CalendarCell
  /** Legacy (Journal): dot colour. */
  colorFor?: (dateKey: string) => DayColor
  /** Legacy: short label under the dot. */
  labelFor?: (dateKey: string) => string | null | undefined
  /** Legacy: dot opacity. */
  intensityFor?: (dateKey: string) => DayIntensity
  titleFor?: (dateKey: string) => string | undefined
  onDayClick?: (dateKey: string) => void
  selectedDate?: string | null
  /** Colour of bars and shading. */
  metric?: CalendarMetric
  /** Muted text beside the month title, e.g. "Tap a night for details". */
  subtitle?: ReactNode
  /** Between the month title and the grid, e.g. a view switch. */
  controls?: ReactNode
  /** Key under the grid. */
  legend?: ReactNode
  ariaLabel?: string
  todayKey?: string
  /** Optional extra mark drawn at the cell's foot (the Journal's mood face). */
  markFor?: (dateKey: string) => ReactNode
  /** Draw today's date number as a filled badge, so today reads apart from a selected day. */
  todayBadge?: boolean
}) {
  const year = month.getFullYear()
  const monthIndex = month.getMonth()
  const firstDay = new Date(year, monthIndex, 1)
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate()
  const leadingBlanks = firstDay.getDay()
  const trailingBlanks = (7 - ((leadingBlanks + daysInMonth) % 7)) % 7
  const monthLabel = formatMonth(firstDay)
  const [monthName, yearLabel] = monthLabel.split(' ')

  const resolve = (key: string): CalendarCell => {
    if (cellFor) return cellFor(key)
    const color = colorFor?.(key) ?? 'empty'
    return { color, label: labelFor?.(key), ariaLabel: titleFor?.(key) }
  }
  const fillColor = METRIC_FILL[metric]

  const days = Array.from({ length: daysInMonth }, (_, i) => localDateKey(new Date(year, monthIndex, i + 1)))

  const navButton =
    'inline-flex h-11 w-11 items-center justify-center rounded-full text-xl text-fg-muted hover:bg-surface-2 hover:text-fg'

  return (
    <div className="max-w-[616px]">
      <div className="mb-1.5 flex flex-wrap items-end justify-between gap-x-3 gap-y-1 border-b-2 border-fg pb-2.5">
        <h2 className="font-heading text-[1.625rem] leading-none font-extrabold tracking-[-0.03em] md:text-[2rem]">
          {monthName} <span className="font-semibold text-main-text">{yearLabel}</span>
        </h2>
        <div className="flex items-center gap-1">
          {subtitle && <span className="mr-2 hidden text-sm text-fg-muted sm:inline">{subtitle}</span>}
          <button
            type="button"
            onClick={() => onMonthChange(new Date(year, monthIndex - 1, 1))}
            className={navButton}
            aria-label="Previous month"
          >
            ‹
          </button>
          <button
            type="button"
            onClick={() => onMonthChange(new Date(year, monthIndex + 1, 1))}
            className={navButton}
            aria-label="Next month"
          >
            ›
          </button>
        </div>
      </div>

      {controls && <div className="mt-2.5 mb-1.5">{controls}</div>}

      <div className="grid grid-cols-7" role="group" aria-label={ariaLabel ?? `${monthLabel} calendar`}>
        {WEEKDAY_LABELS.map((label) => (
          <div
            key={label}
            aria-hidden="true"
            className="border-b border-rule px-0.5 pt-2 pb-1.5 text-xs font-semibold tracking-[0.04em] text-fg-muted uppercase md:px-1.5 md:text-[0.8125rem] md:tracking-[0.08em]"
          >
            {label}
          </div>
        ))}

        {Array.from({ length: leadingBlanks }, (_, i) => (
          <div key={`lead-${i}`} aria-hidden="true" className="h-14 border-r border-b border-border border-b-rule md:h-[76px]" />
        ))}

        {days.map((dateKey, i) => {
          const cell = resolve(dateKey)
          const column = (leadingBlanks + i) % 7
          const intensity = intensityFor?.(dateKey) ?? 1
          const selected = dateKey === selectedDate
          const isToday = dateKey === todayKey
          const shade = cell.shade ? SHADE_PCT[Math.max(0, Math.min(5, cell.shade))] : 0
          const hatched = cell.inProgress
          const background = hatched
            ? 'repeating-linear-gradient(135deg, var(--surface) 0 6px, var(--main-tint) 6px 8px)'
            : shade
              ? `color-mix(in srgb, ${fillColor} ${shade}%, var(--surface))`
              : cell.score
                ? `color-mix(in srgb, ${cell.score.fill} 13%, var(--surface))`
                : undefined
          const base = `relative flex h-14 min-w-0 flex-col justify-between border-b border-b-rule px-1 pt-1.5 pb-1.5 text-left md:h-[76px] md:px-1.5 md:pb-2 ${
            column === 6 ? '' : 'border-r border-r-border'
          }`
          const dayNumber = (
            <span className="flex items-center gap-1">
              <span
                className={`font-heading text-[0.9375rem] leading-none font-bold tabular-nums ${
                  cell.future ? 'text-fg-muted' : isToday ? 'text-ink-text' : 'text-fg'
                } ${
                  todayBadge && isToday
                    ? 'inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-ink-text px-1 !text-surface'
                    : ''
                }`}
              >
                {Number(dateKey.slice(-2))}
              </span>
              {cellFor && cell.color === 'green' && !cell.score && (
                <span aria-hidden="true" className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full bg-good text-on-main">
                  <Icon name="check" size={10} />
                </span>
              )}
            </span>
          )

          if (cell.future) {
            return (
              <div key={dateKey} className={base} aria-label={cell.ariaLabel}>
                {dayNumber}
              </div>
            )
          }

          return (
            <button
              key={dateKey}
              type="button"
              onClick={() => onDayClick?.(dateKey)}
              aria-pressed={selected}
              aria-label={cell.ariaLabel ?? titleFor?.(dateKey)}
              title={titleFor?.(dateKey)}
              data-date={dateKey}
              className={`${base} cursor-pointer hover:bg-surface-2 ${
                selected ? 'z-[1] rounded-md !bg-main-tint shadow-[inset_0_0_0_2px_var(--main-text)]' : ''
              }`}
              style={background && !selected ? { background } : undefined}
            >
              {dayNumber}
              {cell.mark && !cell.score && (
                <span
                  aria-hidden="true"
                  className="absolute top-[7px] right-1.5 h-2 w-2 rounded-full border-2 border-sleep-text"
                />
              )}
              {cell.label && !cell.score && (
                <span
                  className={`hidden text-xs leading-[1.15] [overflow-wrap:anywhere] md:line-clamp-2 ${
                    cell.inProgress ? 'font-semibold text-ink-text' : shade ? 'text-fg' : LABEL_COLOR[cell.color]
                  } ${cell.color === 'green' ? (shade ? 'font-semibold' : 'font-semibold !text-good-text') : ''}`}
                >
                  {cell.label}
                </span>
              )}
              {markFor && <span className="flex justify-end">{markFor(dateKey)}</span>}
              {cell.score ? (
                <span aria-hidden="true" className="grid gap-1">
                  <b
                    className="text-right font-heading text-[0.8125rem] leading-none tabular-nums md:text-[0.9375rem]"
                    style={{ color: cell.score.text }}
                    data-score=""
                  >
                    {cell.score.value}
                  </b>
                  <span className="block h-1 rounded-full" style={{ background: cell.score.fill }} />
                </span>
              ) : cell.fill !== undefined && cell.fill !== null ? (
                <span aria-hidden="true" className="relative mt-1 block h-1.5 overflow-hidden rounded-full bg-track">
                  <i
                    className="absolute inset-y-0 left-0 rounded-full"
                    style={{ width: `${Math.max(0, Math.min(1, cell.fill)) * 100}%`, background: fillColor }}
                  />
                </span>
              ) : (
                !cellFor &&
                cell.color !== 'empty' && (
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 rounded-full ${DOT_FILL[cell.color]}`}
                    style={{ opacity: intensity }}
                  />
                )
              )}
            </button>
          )
        })}

        {Array.from({ length: trailingBlanks }, (_, i) => (
          <div
            key={`trail-${i}`}
            aria-hidden="true"
            className={`h-14 border-b border-b-rule md:h-[76px] ${i === trailingBlanks - 1 ? '' : 'border-r border-r-border'}`}
          />
        ))}
      </div>

      {legend && <div className="mt-3 flex flex-wrap gap-x-[18px] gap-y-1.5 text-sm text-fg-muted">{legend}</div>}
    </div>
  )
}
