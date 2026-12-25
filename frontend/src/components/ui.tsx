/* Shared building blocks for the "Field Notes" redesign (Garden palette).
   Styles follow the reference mockup (design/mockups/direction-c/index.html):
   cards, labels, mastheads, story headlines, status pills, metric rows, empty
   states, rings and bars. Colours come only from the role tokens in index.css.
   Status is never colour alone: every pill carries an icon and a word. */

import { cloneElement, isValidElement, useId, type CSSProperties, type MouseEvent, type ReactElement, type ReactNode } from 'react'
import { Link, type To } from 'react-router'
import { type AskPin, AskAboutThis } from './coach/AskAboutThis'
import type { PageKey } from '../lib/api'
import { PageCoachNote } from './coach/PageCoachNote'
import { Icon, type IconName } from './icons'
import { CardMotionContext, entranceProps, growProps, useCardMotion, useInnerMotion } from '../lib/motion'

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ')

/* ---------- Status ---------- */

/** good = goal met / in range · warn = elevated / well short · attention =
    genuine anomalies only (keep red rare) · neutral = no judgement · info =
    context such as "in progress". */
export type Status = 'good' | 'warn' | 'attention' | 'neutral' | 'info'
/** Pre-redesign names, still accepted so older call sites keep working. */
export type LegacyStatus = 'green' | 'amber' | 'red' | 'muted'

export function toStatus(s: Status | LegacyStatus): Status {
  switch (s) {
    case 'green':
      return 'good'
    case 'amber':
      return 'warn'
    case 'red':
      return 'attention'
    case 'muted':
      return 'neutral'
    default:
      return s
  }
}

const PILL: Record<Status, string> = {
  good: 'bg-good-bg text-good-text',
  warn: 'bg-warn-bg text-warn-text',
  attention: 'bg-attention-bg text-attention-text',
  neutral: 'bg-surface-2 text-fg',
  info: 'bg-ink-tint text-ink-text',
}
const PILL_ICON: Record<Status, IconName> = {
  good: 'check',
  warn: 'up',
  attention: 'alert',
  neutral: 'info',
  info: 'clock',
}
const DOT: Record<Status, string> = {
  good: 'bg-good',
  warn: 'bg-warn',
  attention: 'bg-attention',
  neutral: 'bg-rule-strong',
  info: 'bg-ink-text',
}

/** Icon + word + colour. `icon` overrides the status's default icon
    (e.g. "down" for "below usual"). */
export function StatusPill({
  status,
  children,
  icon,
  className,
}: {
  status: Status | LegacyStatus
  children: ReactNode
  icon?: IconName | null
  className?: string
}) {
  const s = toStatus(status)
  const iconName = icon === undefined ? PILL_ICON[s] : icon
  return (
    <span
      className={cx(
        'fp-transition inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-sm font-semibold leading-normal whitespace-nowrap',
        PILL[s],
        className,
      )}
    >
      {iconName && <Icon name={iconName} size={14} />}
      {children}
    </span>
  )
}

/** @deprecated use StatusPill. Kept so pre-redesign pages compile. */
export const StatusBadge = StatusPill

/** A small swatch dot. Decorative: always put the status in words next to it. */
export function StatusDot({ status }: { status: Status | LegacyStatus }) {
  return <span aria-hidden="true" className={cx('inline-block h-2.5 w-2.5 shrink-0 rounded-[3px]', DOT[toStatus(status)])} />
}

/* ---------- Card & labels ---------- */

export function Card({
  children,
  className,
  as: Tag = 'div',
  ...rest
}: {
  children: ReactNode
  className?: string
  as?: 'div' | 'article' | 'section'
} & Omit<React.HTMLAttributes<HTMLElement>, 'className' | 'children'>) {
  // Release 0.10: every card takes its place in the page's first-view entrance.
  const motion = useCardMotion()
  const enter = entranceProps(motion)
  return (
    <CardMotionContext.Provider value={motion}>
      <Tag
        className={cx(
          'fp-transition min-w-0 rounded-card border border-border bg-surface p-[18px] shadow-card md:p-6',
          enter.className,
          className,
        )}
        {...rest}
        style={enter.style ? { ...enter.style, ...rest.style } : rest.style}
      >
        {children}
      </Tag>
    </CardMotionContext.Provider>
  )
}

/** Card header: a title (h2) on the left, optional aside (pill, sub-text) on the right and,
    for a widget the coach can look at, an "Ask about this" control (R4-13). */
export function CardHead({
  title,
  aside,
  id,
  ask,
}: {
  title: ReactNode
  aside?: ReactNode
  id?: string
  ask?: AskPin
}) {
  return (
    <div className="mb-3.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <h2 id={id} className="font-heading text-[1.375rem] leading-tight font-bold">
        {title}
      </h2>
      {(aside || ask) && (
        <div className="flex flex-wrap items-center gap-x-3 text-sm text-fg-muted">
          {aside && <div>{aside}</div>}
          {ask && <AskAboutThis pin={ask} />}
        </div>
      )}
    </div>
  )
}

/** A card title that opens the page the card comes from (Today's cards). Looks like the title,
    underlines on hover and focus; `page` is said to screen readers ("Steps today, open Activity"). */
export function CardTitleLink({ to, page, children, className, testId }: { to: To; page: string; children: ReactNode; className?: string; testId?: string }) {
  return (
    <Link
      to={to}
      data-testid={testId}
      className={cx(
        'inline-flex min-h-11 items-center text-inherit no-underline decoration-2 underline-offset-4 outline-offset-2 hover:underline focus-visible:underline',
        className,
      )}
    >
      {children}
      <span className="sr-only">, open {page}</span>
    </Link>
  )
}

/** Small uppercase, letter-spaced label ("THE PAST WEEK"). 14px, muted. */
export function SectionLabel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx('mb-3 text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase', className)}>
      {children}
    </div>
  )
}

/* ---------- Masthead & story ---------- */

/** Editorial page header: kicker ("Field notes · Sleep"), a big title (a date
    or month), and optional meta on the right. Underlined with a 2px rule. */
export function Masthead({ kicker, title, meta }: { kicker: ReactNode; title: ReactNode; meta?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4 border-b-2 border-fg pb-3.5">
      <div>
        <div className="text-sm font-semibold tracking-[0.09em] text-main-text uppercase">{kicker}</div>
        <div className="font-heading text-[clamp(2.25rem,1.6rem+2.4vw,3.5rem)] leading-none font-extrabold tracking-[-0.03em] text-headline">
          {title}
        </div>
      </div>
      {meta && <div className="flex flex-wrap items-center gap-2.5 text-[0.9375rem] text-fg-muted">{meta}</div>}
    </header>
  )
}

/** RM-07d: placeholder for a StoryHeadline that's still loading. Same wrapper, type sizes
    and line heights (two headline lines, two lede lines), so the story lands without pushing
    the page down. */
export function StorySkeleton() {
  const bar = 'fp-breathe block rounded-[10px] bg-skeleton'
  return (
    <div aria-hidden="true" className="grid gap-3.5 pt-5 pb-6 md:pt-7 md:pb-8">
      <div className="max-w-[28ch] font-heading text-[clamp(1.75rem,1.15rem+1.9vw,2.75rem)] leading-[1.16]">
        <span className={`${bar} my-[0.08em] h-[1em] w-full`} />
        <span className={`${bar} my-[0.08em] h-[1em] w-2/3`} />
      </div>
      <div className="max-w-[62ch] text-[clamp(1.0625rem,1rem+0.3vw,1.25rem)] leading-normal">
        <span className={`${bar} my-[0.25em] h-[1em] w-full`} />
        <span className={`${bar} my-[0.25em] h-[1em] w-1/2`} />
      </div>
    </div>
  )
}

/** One-sentence, data-generated headline + lede. Wrap the key phrase in <em>
    to get the highlighter style: <StoryHeadline headline={<>You slept <em>6h 49m</em></>} />. */
export function StoryHeadline({
  headline,
  lede,
  id,
  coachPage,
  coachNumbers,
}: {
  headline: ReactNode
  lede?: ReactNode
  id?: string
  /** R4-23: show the coach's short note for this page right under the headline. */
  coachPage?: PageKey
  coachNumbers?: Record<string, string | number>
}) {
  return (
    <>
    <div className="fp-story grid gap-3.5 pt-5 pb-6 md:pt-7 md:pb-8">
      <h1
        id={id}
        className="max-w-[28ch] font-heading text-[clamp(1.75rem,1.15rem+1.9vw,2.75rem)] leading-[1.16] font-bold text-balance text-headline"
      >
        {headline}
      </h1>
      {lede && (
        <p className="m-0 max-w-[62ch] text-[clamp(1.0625rem,1rem+0.3vw,1.25rem)] text-fg-muted [&_b]:font-semibold [&_b]:text-fg">
          {lede}
        </p>
      )}
    </div>
    {coachPage && <PageCoachNote page={coachPage} headline={headline} lede={lede} numbers={coachNumbers} />}
    </>
  )
}

/* ---------- Numbers ---------- */

/** A big number in Figtree with tabular lining digits. */
export function Metric({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={cx('font-heading leading-none font-extrabold tracking-[-0.03em]', className)}>{children}</span>
  )
}

/** Stat tile: label, big value (+ unit), an optional visual, and a hint line
    with a status (icon + words). `accent` colours the top edge, e.g. "var(--c-sleep)". */
export function StatCard({
  label,
  value,
  unit,
  comparison,
  hint,
  hintStatus = 'neutral',
  accent,
  children,
}: {
  label: string
  value: ReactNode
  unit?: string
  /** One-line muted comparison under the value. */
  comparison?: ReactNode
  /** A judgement line, shown with the status's icon and colour. */
  hint?: ReactNode
  hintStatus?: Status | LegacyStatus
  accent?: string
  children?: ReactNode
}) {
  const s = toStatus(hintStatus)
  const hintColor: Record<Status, string> = {
    good: 'text-good-text',
    warn: 'text-warn-text',
    attention: 'text-attention-text',
    neutral: 'text-fg-muted',
    info: 'text-ink-text',
  }
  return (
    <Card className="flex flex-col" style={accent ? { borderTop: `3px solid ${accent}` } : undefined}>
      <SectionLabel className="mb-0">{label}</SectionLabel>
      <div className="mt-2 mb-2.5">
        <Metric className="text-[2.25rem]">{value}</Metric>
        {unit && <span className="ml-1.5 text-base font-normal text-fg-muted">{unit}</span>}
      </div>
      {children}
      {comparison && <div className="text-sm text-fg-muted">{comparison}</div>}
      {hint && (
        <div className={cx('mt-2.5 flex items-start gap-1.5 text-sm', hintColor[s])}>
          <Icon name={PILL_ICON[s]} size={16} className="mt-0.5 shrink-0" />
          <span>{hint}</span>
        </div>
      )}
    </Card>
  )
}

/** Label → value row. Keep label and value close: rows cap at `max-w-xl`.
    `swatch` is a metric colour (e.g. "var(--c-heart)"); `status` + `statusLabel`
    render a pill (icon + word). A status without a label shows no pill — colour
    alone isn't allowed, so give it words. */
export function MetricRow({
  label,
  value,
  swatch,
  status,
  statusLabel,
  badge,
  badgeStatus,
  hint,
}: {
  label: ReactNode
  value: ReactNode
  swatch?: string
  status?: Status | LegacyStatus
  statusLabel?: ReactNode
  /** @deprecated pre-redesign name for statusLabel */
  badge?: ReactNode
  /** @deprecated pre-redesign name for status (of the badge) */
  badgeStatus?: Status | LegacyStatus
  hint?: ReactNode
}) {
  const pillStatus = badgeStatus ?? status ?? 'neutral'
  const pillLabel = statusLabel ?? badge
  return (
    <div className="max-w-xl border-b border-border py-3 last:border-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <span className="flex items-center gap-2 font-medium">
          {swatch && <span aria-hidden="true" className="inline-block h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: swatch }} />}
          {label}
        </span>
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-heading text-lg font-bold">{value}</span>
          {pillLabel && <StatusPill status={pillStatus}>{pillLabel}</StatusPill>}
        </span>
      </div>
      {hint && <div className="mt-1 text-sm text-fg-muted">{hint}</div>}
    </div>
  )
}

/* ---------- Empty / note ---------- */

/** Friendly empty state: what's missing, why, and (optionally) what to do. */
export function EmptyState({
  title,
  children,
  action,
  icon = 'info',
}: {
  title: ReactNode
  children?: ReactNode
  action?: ReactNode
  icon?: IconName
}) {
  return (
    <div className="grid gap-2 rounded-card-sm bg-surface-2 px-4 py-3.5" role="status">
      <div className="flex items-center gap-2 font-semibold">
        <Icon name={icon} size={18} className="text-ink-text" />
        {title}
      </div>
      {children && <p className="m-0 text-[0.9375rem] text-fg-muted">{children}</p>}
      {action && <div>{action}</div>}
    </div>
  )
}

/** Muted inline note with an info icon. */
export function Note({ children, icon = 'info' }: { children: ReactNode; icon?: IconName }) {
  return (
    <p className="m-0 flex items-start gap-1.5 text-sm text-fg-muted">
      <Icon name={icon} size={16} className="mt-0.5 shrink-0" />
      <span>{children}</span>
    </p>
  )
}

/** Primary action: forest-green pill, 46px tall. */
export function Button({
  children,
  className,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      className={cx(
        'min-h-[46px] rounded-full bg-main-text px-[22px] py-2.5 font-heading font-bold text-on-main disabled:cursor-not-allowed disabled:bg-track disabled:text-fg-muted aria-disabled:cursor-not-allowed aria-disabled:bg-track aria-disabled:text-fg-muted',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  )
}

/* ---------- Why a button is disabled ---------- */

type ButtonEl = ReactElement<React.ButtonHTMLAttributes<HTMLButtonElement>>

/** Wraps ONE button. While `reason` is set, the button looks disabled but stays hoverable and
    focusable (aria-disabled, clicks ignored, a submit never fires), and a tooltip in the app's
    card style says why: on hover and on keyboard focus, linked via aria-describedby.
    With `reason` null the button is left as passed (inside the same wrapper). Use it for lasting reasons
    ("type a path first"), not the split second a request is running. */
export function WhyDisabled({
  reason,
  children,
  align = 'start',
  dim = true,
  wrapperClassName = 'relative inline-flex',
  keepClick = false,
}: {
  reason: string | null | undefined | false
  children: ButtonEl
  align?: 'start' | 'end'
  /** Fade the button while disabled. Pass false for the shared `Button`, which already restyles itself. */
  dim?: boolean
  /** Classes for the wrapper around the button (default `relative inline-flex`). The tooltip is positioned
      against the nearest `relative` ancestor-or-wrapper: drop `relative` here and put it on a wider
      container when the button sits mid-row, so the tooltip cannot run off-screen. */
  wrapperClassName?: string
  /** Keep the button's own onClick (for buttons whose handler guards itself and shows a message). */
  keepClick?: boolean
}) {
  const id = useId()
  if (!isValidElement(children)) return children
  // The wrapper is always rendered, so the button keeps its place in the tree (and keyboard
  // focus) when the reason comes and goes.
  const orig = children.props
  const button = reason
    ? cloneElement(children, {
        disabled: false,
        'aria-disabled': true,
        'aria-describedby': cx(orig['aria-describedby'], id),
        ...(keepClick ? {} : { onClick: (e: MouseEvent<HTMLButtonElement>) => e.preventDefault() }),
        className: cx(orig.className, 'aria-disabled:cursor-not-allowed', dim && 'aria-disabled:opacity-60'),
      })
    : children
  return (
    <span className={cx('group', wrapperClassName)}>
      {button}
      {reason && (
        <span
          id={id}
          role="tooltip"
          className={cx(
            'pointer-events-none absolute bottom-full z-20 mb-2 w-max max-w-[min(18rem,calc(100vw-3rem))] rounded-[10px] border border-border bg-surface px-3 py-2 text-left text-sm font-medium text-fg opacity-0 shadow-lg transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 motion-reduce:transition-none',
            align === 'end' ? 'right-0' : 'left-0',
          )}
        >
          {reason}
        </span>
      )}
    </span>
  )
}

/* ---------- Progress ---------- */

/** Circular "percent of goal" ring. Only for goal-relative values. */
export function ProgressRing({
  progress,
  size = 72,
  stroke = 8,
  color = 'var(--main)',
  label,
}: {
  progress: number
  size?: number
  stroke?: number
  color?: string
  label?: ReactNode
}) {
  const radius = (size - stroke) / 2
  const circumference = 2 * Math.PI * radius
  const clamped = Math.max(0, Math.min(1, progress))
  const offset = circumference * (1 - clamped)
  const inner = useInnerMotion()
  const ring = inner.animate
    ? { className: 'fp-ring', style: { '--fp-ring-from': `${circumference}`, '--fp-delay': `${inner.delay}ms` } as CSSProperties }
    : {}

  return (
    <div className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={radius} stroke="var(--track)" strokeWidth={stroke} fill="none" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={color}
          strokeWidth={stroke}
          fill="none"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
          {...ring}
        />
      </svg>
      {label && <div className="absolute inset-0 flex items-center justify-center font-heading font-bold">{label}</div>}
    </div>
  )
}

/** Thin linear fill for simple progress. `marker` (0–1) draws a goal tick. */
export function ProgressBar({
  progress,
  color = 'var(--main)',
  marker,
}: {
  progress: number
  color?: string
  marker?: number
}) {
  const clamped = Math.max(0, Math.min(1, progress))
  const grow = growProps(useInnerMotion(), 0, 'x')
  return (
    <div className="relative h-2 w-full rounded-full bg-track">
      <div className={cx('h-2 rounded-full', grow.className)} style={{ width: `${clamped * 100}%`, backgroundColor: color, ...grow.style }} />
      {marker !== undefined && (
        <span
          aria-hidden="true"
          className="absolute -top-1 -bottom-1 w-0.5 bg-ink-text"
          style={{ left: `${Math.max(0, Math.min(1, marker)) * 100}%` }}
        />
      )}
    </div>
  )
}

/** Legend item: a swatch (fill, dashed line or dotted line) + label. */
export function LegendItem({
  color,
  kind = 'fill',
  children,
}: {
  color: string
  kind?: 'fill' | 'dashed' | 'dotted'
  children: ReactNode
}) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {kind === 'fill' ? (
        <i aria-hidden="true" className="inline-block h-3 w-3 rounded-[3px]" style={{ background: color }} />
      ) : (
        <i
          aria-hidden="true"
          className="inline-block w-4"
          style={{ borderTop: `2px ${kind === 'dashed' ? 'dashed' : 'dotted'} ${color}` }}
        />
      )}
      {children}
    </span>
  )
}
