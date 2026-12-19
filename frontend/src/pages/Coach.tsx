/* The Coach page (R4-12): the same conversation as the docked panel, at full width, with the
   chat list on the left (search, new chat, delete). On a phone the list replaces the
   conversation while "Chats" is open. Leaving the page keeps the conversation in the panel. */

import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { ChatMessages } from '../components/coach/ChatMessages'
import { useChat } from '../components/coach/ChatProvider'
import { Composer } from '../components/coach/Composer'
import { HistoryList } from '../components/coach/HistoryList'
import { Icon } from '../components/icons'

export function Coach() {
  const { newChat, openConversation } = useChat()
  const [params, setParams] = useSearchParams()
  const [showList, setShowList] = useState(false)
  const q = params.get('q') ?? ''

  // The page is exactly one screen tall: lock the document so a phone can't drag it
  // (rubber-band) and show empty space; only the conversation and chat list scroll.
  useEffect(() => {
    document.documentElement.classList.add('fp-lock-scroll')
    return () => document.documentElement.classList.remove('fp-lock-scroll')
  }, [])

  const setQ = (next: string) => setParams(next ? { q: next } : {}, { replace: true })
  const open = (id: string) => {
    setShowList(false)
    void openConversation(id)
  }

  return (
    <div className="grid h-[calc(100dvh-var(--tabbar-h))] min-h-[420px] overflow-hidden bg-surface md:h-dvh md:grid-cols-[280px_minmax(0,1fr)]">
      <aside
        aria-label="Your chats"
        className={`${showList ? 'flex' : 'hidden'} min-h-0 flex-col border-r border-border bg-surface md:flex`}
      >
        <div className="flex items-center gap-2 px-3.5 pt-3">
          <h2 className="m-0 flex-1 font-heading text-base font-bold">Chats</h2>
          <button
            type="button"
            onClick={() => {
              newChat()
              setShowList(false)
            }}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border px-3.5 text-sm font-semibold hover:bg-surface-2"
          >
            <Icon name="plus" size={16} />
            New chat
          </button>
        </div>
        <HistoryList q={q} onQChange={setQ} onOpen={open} />
      </aside>
      <section aria-label="Conversation" className={`${showList ? 'hidden' : 'flex'} min-h-0 min-w-0 flex-col md:flex`}>
        <header className="flex items-center gap-2 border-b border-border py-2 pr-2 pl-3.5">
          <h1 className="m-0 flex-1 font-heading text-xl font-bold">Coach</h1>
          <button
            type="button"
            onClick={() => setShowList(true)}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border px-3.5 text-sm font-semibold hover:bg-surface-2 md:hidden"
          >
            <Icon name="history" size={16} />
            Chats
          </button>
          <button
            type="button"
            onClick={newChat}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border px-3.5 text-sm font-semibold hover:bg-surface-2 md:hidden"
          >
            <Icon name="plus" size={16} />
            New chat
          </button>
        </header>
        <ChatMessages />
        <Composer />
      </section>
    </div>
  )
}
