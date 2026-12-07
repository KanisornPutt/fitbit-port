/* "Ask about this" (R4-13): pins a card's metric, dates and visible numbers to the chat and
   opens the coach. Nothing is sent from here: the pin shows as a removable chip above the
   input, and goes out only with a message the user sends. */

import type { PinnedItem } from '../../lib/chatApi'
import { Icon } from '../icons'
import { useChat } from './ChatProvider'

export type AskPin = PinnedItem

export function AskAboutThis({ pin }: { pin: AskPin }) {
  const { pins, pin: add, openPanel } = useChat()
  const attached = pins.some((p) => p.label === pin.label && p.metric === pin.metric && p.range === pin.range)
  return (
    <button
      type="button"
      aria-pressed={attached}
      aria-label={`Ask about this: ${pin.label}`}
      onClick={() => {
        add(pin)
        openPanel()
      }}
      className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold ${
        attached ? 'border-main bg-main-tint text-main-text' : 'border-border bg-surface text-fg-muted hover:border-main hover:bg-main-tint hover:text-main-text'
      }`}
    >
      <Icon name="pin" size={16} />
      {attached ? 'Attached' : 'Ask about this'}
    </button>
  )
}
