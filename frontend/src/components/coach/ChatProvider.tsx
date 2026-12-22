/* App-wide coach chat state (R4-12): the current conversation, its messages, pinned items,
   the model, streaming status and whether the panel / sheet is open. One provider in the
   Shell, so the docked panel and the /coach page show the same conversation and a chat keeps
   streaming while you move between pages. */

import { useQueryClient } from '@tanstack/react-query'
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  type ActionStatus,
  type ChatActionData,
  type ChatErrorData,
  type ChatModel,
  ChatHttpError,
  decideAction,
  deleteAllConversations,
  deleteConversation,
  fetchConversation,
  type PinnedItem,
  type ChatEvent,
  stopRun,
  streamChat,
  type StoredMessage,
  type ToolLine,
  watchRun,
} from '../../lib/chatApi'
import { clearAway, markAway, takeOpenRun, writeOpenRun } from '../../lib/chatMarks'
import { useLocation, useNavigate } from 'react-router'
import { readPanelPrefs, writePanelPrefs } from '../../lib/panelPrefs'

/** Below this width (px) the coach opens as the Coach tab, not a sheet. */
const PHONE_MAX = 768

export type ActionState = ChatActionData & { status: ActionStatus; busy?: boolean; problem?: string }

export type ChatMessage = {
  id: string
  role: 'user' | 'assistant'
  text: string
  context?: PinnedItem[]
  tools: ToolLine[]
  actions: ActionState[]
  capReached?: boolean
  error?: ChatErrorData
  aborted?: boolean
  streaming?: boolean
  /** Sent or answered in this session (not loaded from history): its bubble rises in once. */
  fresh?: boolean
}

export type ChatStatus = 'idle' | 'streaming' | 'loading'

export type ChatApi = {
  conversationId: string | null
  messages: ChatMessage[]
  pins: PinnedItem[]
  pinNotice: string | null
  model: ChatModel
  status: ChatStatus
  coachOff: boolean
  loadError: string | null
  /** The docked panel is collapsed to its rail (≥ 1100 px). */
  collapsed: boolean
  /** The sheet is open (< 1100 px). */
  sheetOpen: boolean
  /** The docked panel's remembered width in px (before it is clamped to the window). */
  panelWidth: number
  setPanelWidth: (w: number) => void
  send: (text: string) => Promise<void>
  stop: () => void
  /** Re-ask the last question on another model (the "Try Sonnet" button). */
  retryWith: (model: ChatModel) => Promise<void>
  newChat: () => void
  openConversation: (id: string) => Promise<void>
  removeConversation: (id: string) => Promise<void>
  removeAll: () => Promise<void>
  setModel: (m: ChatModel) => void
  pin: (item: PinnedItem) => void
  unpin: (index: number) => void
  openPanel: () => void
  /** Put text in the message box and open the coach, without sending it. */
  prefill: (text: string) => void
  /** The text waiting for the message box (read once by the Composer). */
  draft: string | null
  clearDraft: () => void
  closeSheet: () => void
  setCollapsed: (c: boolean) => void
  decide: (messageId: string, actionId: string, decision: 'confirm' | 'reject') => Promise<void>
}

const noop = () => {}
export const NO_CHAT: ChatApi = {
  conversationId: null,
  messages: [],
  pins: [],
  pinNotice: null,
  model: 'opus',
  status: 'idle',
  coachOff: false,
  loadError: null,
  collapsed: true,
  sheetOpen: false,
  panelWidth: 380,
  setPanelWidth: noop,
  send: async () => {},
  stop: noop,
  retryWith: async () => {},
  newChat: noop,
  openConversation: async () => {},
  removeConversation: async () => {},
  removeAll: async () => {
    await deleteAllConversations()
  },
  setModel: noop,
  pin: noop,
  unpin: noop,
  openPanel: noop,
  prefill: noop,
  draft: null,
  clearDraft: noop,
  closeSheet: noop,
  setCollapsed: noop,
  decide: async () => {},
}

/** Exported for the dev Motion preview (0.12.1), which supplies its own `decide`. */
export const ChatContext = createContext<ChatApi>(NO_CHAT)

/** The chat state. Outside a provider (a page rendered on its own in a test) it is inert. */
export const useChat = () => useContext(ChatContext)

const MAX_PINS = 8
const MAX_PIN_BYTES = 1900 // the server allows 2 KB for all pins together

let counter = 0
const nextId = () => `m${++counter}`

const sameItem = (a: PinnedItem, b: PinnedItem) => a.label === b.label && a.metric === b.metric && a.range === b.range

function fromStored(m: StoredMessage): ChatMessage {
  return {
    id: nextId(),
    role: m.role,
    text: m.text ?? '',
    context: m.context,
    tools: m.tools ?? [],
    actions: (m.actions ?? []).map((a) => ({ ...a, status: a.status ?? 'pending' })),
    capReached: m.cap_reached,
    error: m.error,
    aborted: m.aborted,
  }
}

export function ChatProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient()
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [pins, setPins] = useState<PinnedItem[]>([])
  const [pinNotice, setPinNotice] = useState<string | null>(null)
  const [model, setModel] = useState<ChatModel>('opus')
  const [status, setStatus] = useState<ChatStatus>('idle')
  const [coachOff, setCoachOff] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [collapsed, setCollapsedState] = useState(() => readPanelPrefs().collapsed)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [panelWidth, setPanelWidthState] = useState(() => readPanelPrefs().width)

  const abortRef = useRef<AbortController | null>(null)
  const convRef = useRef<string | null>(null)
  const modelRef = useRef<ChatModel>('opus')
  const pinsRef = useRef<PinnedItem[]>([])
  const messagesRef = useRef<ChatMessage[]>([])
  const statusRef = useRef<ChatStatus>('idle')
  // Event handlers read the latest state through refs, so they stay stable between renders.
  useEffect(() => {
    convRef.current = conversationId
    modelRef.current = model
    pinsRef.current = pins
    messagesRef.current = messages
    statusRef.current = status
  })

  const stoppingRef = useRef(false) // Stop was pressed for the answer being watched
  const watchConvRef = useRef<string | null>(null) // the chat whose answer is being watched
  const reattachTries = useRef(0)

  const patchMessage = useCallback((id: string, fn: (m: ChatMessage) => ChatMessage) => {
    setMessages((ms) => ms.map((m) => (m.id === id ? fn(m) : m)))
  }, [])

  const refreshHistory = useCallback(() => client.invalidateQueries({ queryKey: ['chat', 'conversations'] }), [client])

  /** Stop watching the answer (New chat, another chat, leaving the app). The answer
      keeps going on the server (backlog 31); only Stop ends it. */
  const detach = useCallback(() => {
    const controller = abortRef.current
    if (!controller) return
    if (watchConvRef.current && statusRef.current === 'streaming' && !stoppingRef.current) markAway(watchConvRef.current)
    abortRef.current = null
    watchConvRef.current = null
    controller.abort()
  }, [])

  const openRef = useRef<(id: string, attach?: boolean) => Promise<void>>(async () => {})

  /** Feed one answer's events into its bubble, whether it was just asked or re-attached. */
  const consume = useCallback(
    async (aid: string, events: AsyncGenerator<ChatEvent>, controller: AbortController) => {
      let sawEnd = false
      let after: { reopen: string; attach: boolean } | null = null
      try {
        for await (const ev of events) {
          if (ev.type === 'started') {
            watchConvRef.current = ev.conversationId
            if (convRef.current !== ev.conversationId) {
              convRef.current = ev.conversationId
              setConversationId(ev.conversationId)
            }
            // Stop pressed before the server named the chat: send it now.
            if (stoppingRef.current) stopRun(ev.conversationId).catch(() => controller.abort())
            refreshHistory() // the chat (maybe new) shows in History as answering
          } else if (ev.type === 'token') patchMessage(aid, (m) => ({ ...m, text: m.text + ev.text }))
          else if (ev.type === 'tool') patchMessage(aid, (m) => ({ ...m, tools: [...m.tools, { tool: ev.tool, summary: ev.summary }] }))
          else if (ev.type === 'confirm')
            patchMessage(aid, (m) => ({ ...m, actions: [...m.actions, { ...ev.action, status: 'pending' }] }))
          else if (ev.type === 'done') {
            sawEnd = true
            reattachTries.current = 0
            if (ev.data.conversation_id && abortRef.current === controller && convRef.current !== ev.data.conversation_id) {
              convRef.current = ev.data.conversation_id
              setConversationId(ev.data.conversation_id)
            }
            patchMessage(aid, (m) => ({ ...m, streaming: false, capReached: ev.data.cap_reached || undefined }))
          } else if (ev.type === 'error') {
            sawEnd = true
            patchMessage(aid, (m) => ({ ...m, streaming: false, error: ev.error }))
          }
        }
      } catch (e) {
        sawEnd = true
        const conv = watchConvRef.current
        if (controller.signal.aborted) {
          // We stopped watching. With Stop it's the end of the answer; otherwise the
          // bubble is gone from the screen and the answer goes on.
          if (stoppingRef.current) patchMessage(aid, (m) => ({ ...m, streaming: false, aborted: true }))
        } else if (e instanceof ChatHttpError && e.status === 503) {
          setCoachOff(true)
          patchMessage(aid, (m) => ({ ...m, streaming: false, error: { code: 'coach_off', message: '' } }))
        } else if (e instanceof ChatHttpError && e.status === 409) {
          patchMessage(aid, (m) => ({ ...m, streaming: false, error: { code: 'in_progress', message: '' } }))
        } else if (e instanceof ChatHttpError && e.status === 404 && conv) {
          after = { reopen: conv, attach: false } // the answer ended before we got there
        } else if (conv && reattachTries.current < 3) {
          // The connection dropped (phone asleep, network blip): the answer is still
          // going on the server, so pick it up again.
          reattachTries.current += 1
          after = { reopen: conv, attach: true }
        } else {
          patchMessage(aid, (m) => ({ ...m, streaming: false, error: { code: 'network', message: '' } }))
        }
      } finally {
        const stopped = stoppingRef.current // read now: the updater below runs later
        if (!sawEnd) patchMessage(aid, (m) => ({ ...m, streaming: false, aborted: stopped || undefined }))
        if (abortRef.current === controller) {
          abortRef.current = null
          watchConvRef.current = null
          stoppingRef.current = false
          if (!after) setStatus('idle')
        }
        refreshHistory()
      }
      if (after && convRef.current === after.reopen && abortRef.current === null) {
        const { reopen, attach } = after
        if (attach) await new Promise((r) => setTimeout(r, 1000))
        if (convRef.current === reopen && abortRef.current === null) await openRef.current(reopen, attach)
        else setStatus('idle')
      }
    },
    [patchMessage, refreshHistory],
  )

  const run = useCallback(
    async (text: string, context: PinnedItem[], useModel: ChatModel) => {
      const userMsg: ChatMessage = { id: nextId(), role: 'user', text, context: context.length ? context : undefined, tools: [], actions: [], fresh: true }
      const aid = nextId()
      const botMsg: ChatMessage = { id: aid, role: 'assistant', text: '', tools: [], actions: [], streaming: true, fresh: true }
      setMessages((ms) => [...ms, userMsg, botMsg])
      setStatus('streaming')
      setLoadError(null)
      const controller = new AbortController()
      abortRef.current = controller
      stoppingRef.current = false
      watchConvRef.current = convRef.current
      reattachTries.current = 0
      const body = {
        message: text,
        model: useModel,
        ...(convRef.current ? { conversation_id: convRef.current } : {}),
        ...(context.length ? { context } : {}),
      }
      await consume(aid, streamChat(body, controller.signal), controller)
    },
    [consume],
  )

  /** Follow an answer still being written in the open chat, from its start. */
  const attach = useCallback(
    async (conv: string) => {
      const aid = nextId()
      setMessages((ms) => [...ms, { id: aid, role: 'assistant', text: '', tools: [], actions: [], streaming: true }])
      setStatus('streaming')
      const controller = new AbortController()
      abortRef.current = controller
      stoppingRef.current = false
      watchConvRef.current = conv
      await consume(aid, watchRun(conv, controller.signal), controller)
    },
    [consume],
  )

  const send = useCallback(
    async (raw: string) => {
      const text = raw.trim()
      if (!text || statusRef.current !== 'idle') return
      const context = pinsRef.current
      setPins([])
      setPinNotice(null)
      await run(text, context, modelRef.current)
    },
    [run],
  )

  /** Stop: the only thing that ends an answer early (D-B1). */
  const stop = useCallback(() => {
    if (statusRef.current !== 'streaming' || !abortRef.current) return
    stoppingRef.current = true
    const conv = watchConvRef.current
    if (!conv) return // the server hasn't named the chat yet; `started` sends the stop
    const controller = abortRef.current
    stopRun(conv).catch(() => controller.abort())
  }, [])

  const retryWith = useCallback(
    async (next: ChatModel) => {
      if (statusRef.current !== 'idle') return
      const ms = messagesRef.current
      const lastUser = [...ms].reverse().find((m) => m.role === 'user')
      if (!lastUser) return
      // Drop the failed attempt from the screen; the question is asked again.
      const cut = ms.lastIndexOf(lastUser)
      setMessages(ms.slice(0, cut))
      setModel(next)
      modelRef.current = next
      await run(lastUser.text, lastUser.context ?? [], next)
    },
    [run],
  )

  const newChat = useCallback(() => {
    detach()
    convRef.current = null
    setConversationId(null)
    setMessages([])
    setModel('opus')
    setLoadError(null)
    setStatus('idle')
  }, [detach])

  const openConversation = useCallback(
    async (id: string, follow = true) => {
      detach()
      setStatus('loading')
      setLoadError(null)
      let running = false
      try {
        const conv = await fetchConversation(id)
        convRef.current = conv.id
        setConversationId(conv.id)
        setMessages(conv.messages.map(fromStored))
        clearAway(conv.id)
        running = follow && !!conv.running
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : "Couldn't open that chat")
      }
      if (running) await attach(id)
      else setStatus('idle')
    },
    [detach, attach],
  )
  useEffect(() => {
    openRef.current = openConversation
  })

  // Leaving the app never stops an answer: remember the chat so a reload re-opens it,
  // and mark it so History shows a dot if you come back another way.
  useEffect(() => {
    const onHide = () => {
      const c = watchConvRef.current
      if (c && statusRef.current === 'streaming' && !stoppingRef.current) {
        writeOpenRun(c)
        markAway(c)
      }
    }
    window.addEventListener('pagehide', onHide)
    const reopen = takeOpenRun()
    if (reopen) void openRef.current(reopen)
    return () => {
      window.removeEventListener('pagehide', onHide)
      detach()
    }
  }, [detach])

  const removeConversation = useCallback(
    async (id: string) => {
      await deleteConversation(id)
      if (convRef.current === id) newChat()
      refreshHistory()
    },
    [newChat, refreshHistory],
  )

  const removeAll = useCallback(async () => {
    await deleteAllConversations()
    newChat()
    refreshHistory()
  }, [newChat, refreshHistory])

  const pin = useCallback((item: PinnedItem) => {
    setPinNotice(null)
    setPins((cur) => {
      const next = cur.some((p) => sameItem(p, item)) ? cur.map((p) => (sameItem(p, item) ? item : p)) : [...cur, item]
      if (next.length > MAX_PINS || new TextEncoder().encode(JSON.stringify(next)).length > MAX_PIN_BYTES) {
        setPinNotice('That is too much to attach at once. Remove a card first.')
        return cur
      }
      return next
    })
  }, [])

  const unpin = useCallback((index: number) => {
    setPinNotice(null)
    setPins((cur) => cur.filter((_, i) => i !== index))
  }, [])

  const navigate = useNavigate()
  const onCoachPage = useLocation().pathname.startsWith('/coach')
  // On a phone the coach is the Coach tab, never a sheet over the page (iOS keyboard + overlay
  // let the page behind show and scroll). Pins and drafts carry over: this state is app-wide.
  const openPanel = useCallback(() => {
    if (window.innerWidth < PHONE_MAX) {
      if (!onCoachPage) navigate('/coach')
      return
    }
    setSheetOpen(true)
    setCollapsedState(false)
    writePanelPrefs({ collapsed: false })
  }, [navigate, onCoachPage])
  const [draft, setDraft] = useState<string | null>(null)
  const prefill = useCallback(
    (text: string) => {
      setDraft(text)
      openPanel()
    },
    [openPanel],
  )
  const clearDraft = useCallback(() => setDraft(null), [])
  const setPanelWidth = useCallback((w: number) => {
    setPanelWidthState(w)
    writePanelPrefs({ width: w })
  }, [])
  const closeSheet = useCallback(() => setSheetOpen(false), [])
  const setCollapsed = useCallback((c: boolean) => {
    setCollapsedState(c)
    writePanelPrefs({ collapsed: c })
  }, [])

  const decide = useCallback(
    async (messageId: string, actionId: string, decision: 'confirm' | 'reject') => {
      const patchAction = (fn: (a: ActionState) => ActionState) =>
        patchMessage(messageId, (m) => ({ ...m, actions: m.actions.map((a) => (a.action_id === actionId ? fn(a) : a)) }))
      patchAction((a) => ({ ...a, busy: true, problem: undefined }))
      try {
        await decideAction(actionId, decision)
        patchAction((a) => ({ ...a, busy: false, status: decision === 'confirm' ? 'done' : 'rejected' }))
        if (decision === 'confirm') {
          for (const queryKey of [['coach', 'notes'], ['goals'], ['goalSeries'], ['journal'], ['summary']])
            client.invalidateQueries({ queryKey })
        }
      } catch (e) {
        if (e instanceof ChatHttpError && e.message === 'expired') patchAction((a) => ({ ...a, busy: false, status: 'expired' }))
        else patchAction((a) => ({ ...a, busy: false, problem: "That didn't go through. Try again." }))
      }
    },
    [client, patchMessage],
  )

  const value = useMemo<ChatApi>(
    () => ({
      conversationId,
      messages,
      pins,
      pinNotice,
      model,
      status,
      coachOff,
      loadError,
      collapsed,
      sheetOpen,
      panelWidth,
      setPanelWidth,
      send,
      stop,
      retryWith,
      newChat,
      openConversation,
      removeConversation,
      removeAll,
      setModel,
      pin,
      unpin,
      openPanel,
      prefill,
      draft,
      clearDraft,
      closeSheet,
      setCollapsed,
      decide,
    }),
    [conversationId, messages, pins, pinNotice, model, status, coachOff, loadError, collapsed, sheetOpen, panelWidth, setPanelWidth, send, stop, retryWith, newChat, openConversation, removeConversation, removeAll, pin, unpin, openPanel, prefill, draft, clearDraft, closeSheet, setCollapsed, decide],
  )

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>
}
