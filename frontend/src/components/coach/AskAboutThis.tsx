/* "Ask about this" (R4-13): pins a card's metric, dates and visible numbers to the chat and
   opens the coach. Nothing is sent from here: the pin shows as a removable chip above the
   input, and goes out only with a message the user sends. */

import type { PinnedItem } from '../../lib/chatApi'
import { ASK_FLASH_MS, prefersReducedMotion } from '../../lib/motion'
import { Icon } from '../icons'
import { useChat } from './ChatProvider'

export type AskPin = PinnedItem

/** RM-07f: an outline in --main around the card, fading out over 600 ms. It is drawn on the
    card itself (an outline takes no space, so nothing in the layout changes), which keeps it in
    place when opening the coach panel pushes the page sideways. It starts two frames after the
    click, once the panel has opened, and if that push left the Ask button out of view, the
    button scrolls back in first. Under reduced motion: no flash, and the scroll is instant. */
const FLASH_CLASS = 'fp-ask-flash'

function afterLayout(fn: () => void) {
  if (typeof requestAnimationFrame !== 'function') return void setTimeout(fn, 0)
  requestAnimationFrame(() => requestAnimationFrame(fn))
}

function flashCard(from: HTMLElement) {
  const card = from.closest<HTMLElement>('.rounded-card, article, section')
  if (!card) return
  const reduced = prefersReducedMotion()
  afterLayout(() => {
    const r = from.getBoundingClientRect()
    if (r.bottom < 0 || r.top > window.innerHeight)
      from.scrollIntoView?.({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' })
    if (reduced) return
    card.classList.remove(FLASH_CLASS)
    void card.offsetWidth // restart the animation on a quick second click
    card.classList.add(FLASH_CLASS)
    const done = () => card.classList.remove(FLASH_CLASS)
    card.addEventListener('animationend', (e) => e.animationName === 'fp-ask-flash' && done(), { once: true })
    setTimeout(done, ASK_FLASH_MS + 200)
  })
}

export function AskAboutThis({ pin }: { pin: AskPin }) {
  const { pins, pin: add, openPanel } = useChat()
  const attached = pins.some((p) => p.label === pin.label && p.metric === pin.metric && p.range === pin.range)
  return (
    <button
      type="button"
      aria-pressed={attached}
      aria-label={`Ask about this: ${pin.label}`}
      onClick={(e) => {
        flashCard(e.currentTarget)
        add(pin)
        openPanel()
      }}
      // 44px hit area (tap-target rule), compact pill inside it.
      className="group -my-2 inline-flex min-h-11 items-center"
    >
      <span
        className={`inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[0.8125rem] font-semibold ${
          attached
            ? 'border-main bg-main-tint text-main-text'
            : 'border-border bg-surface text-fg-muted group-hover:border-main group-hover:bg-main-tint group-hover:text-main-text'
        }`}
      >
        <Icon name="pin" size={13} />
        {attached ? 'Attached' : 'Ask'}
      </span>
    </button>
  )
}
