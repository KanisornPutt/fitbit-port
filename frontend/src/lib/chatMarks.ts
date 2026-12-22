/* Chat list marks (backlog 31, D-B5): chats you left while the coach was still answering
   ("away"), so History can show a dot once the answer is in, until you open the chat.
   Plus the chat that was answering when the page went away, so a reload re-opens it. */

import { useSyncExternalStore } from 'react'

const AWAY_KEY = 'fp.coach.away'
const OPEN_KEY = 'fp.coach.openRun'
const EVENT = 'fp-chat-marks'

function readAway(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(AWAY_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}

function writeAway(ids: string[]) {
  try {
    localStorage.setItem(AWAY_KEY, JSON.stringify(ids.slice(-50)))
  } catch {
    /* storage full or off: the dot is a nicety */
  }
  window.dispatchEvent(new Event(EVENT))
}

export function markAway(id: string) {
  const ids = readAway()
  if (!ids.includes(id)) writeAway([...ids, id])
}

export function clearAway(id: string) {
  const ids = readAway()
  if (ids.includes(id)) writeAway(ids.filter((x) => x !== id))
}

let snapshot = ''
function getSnapshot(): string {
  const next = readAway().join(',')
  if (next !== snapshot) snapshot = next
  return snapshot
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb)
  window.addEventListener('storage', cb)
  return () => {
    window.removeEventListener(EVENT, cb)
    window.removeEventListener('storage', cb)
  }
}

/** The chats left while answering, as a set. */
export function useAwayChats(): Set<string> {
  const s = useSyncExternalStore(subscribe, getSnapshot)
  return new Set(s ? s.split(',') : [])
}

export function writeOpenRun(id: string) {
  try {
    localStorage.setItem(OPEN_KEY, id)
  } catch {
    /* ignore */
  }
}

/** Read and forget the chat that was answering when the page went away. */
export function takeOpenRun(): string | null {
  try {
    const id = localStorage.getItem(OPEN_KEY)
    localStorage.removeItem(OPEN_KEY)
    return id
  } catch {
    return null
  }
}
