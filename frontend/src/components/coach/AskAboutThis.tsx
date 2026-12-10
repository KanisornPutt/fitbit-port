/* "Ask about this" (R4-13): pins a card's metric, dates and visible numbers to the chat and
   opens the coach. Nothing is sent from here: the pin shows as a removable chip above the
   input, and goes out only with a message the user sends. */

import type { PinnedItem } from '../../lib/chatApi'
import { prefersReducedMotion } from '../../lib/motion'
import { Icon } from '../icons'
import { useChat } from './ChatProvider'

export type AskPin = PinnedItem

/** RM-07f: an outline in --main over the card, fading out over 600 ms. A fixed overlay, so
    nothing in the layout changes. The CSS animation is off under reduced motion (no flash). */
function flashCard(from: HTMLElement) {
  const card = from.closest<HTMLElement>('.rounded-card, article, section')
  if (!card || prefersReducedMotion()) return
  const r = card.getBoundingClientRect()
  const el = document.createElement('div')
  el.className = 'fp-ask-flash'
  el.setAttribute('aria-hidden', 'true')
  Object.assign(el.style, { top: `${r.top}px`, left: `${r.left}px`, width: `${r.width}px`, height: `${r.height}px` })
  document.body.appendChild(el)
  const remove = () => el.remove()
  el.addEventListener('animationend', remove)
  setTimeout(remove, 800)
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
