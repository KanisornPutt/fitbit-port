import { describe, expect, it } from 'vitest'
import { type ChatEvent, readEvents } from './chatApi'

function streamOf(chunks: string[]) {
  const enc = new TextEncoder()
  return new ReadableStream<Uint8Array>({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch))
      c.close()
    },
  })
}

async function collect(chunks: string[]) {
  const out: ChatEvent[] = []
  for await (const ev of readEvents(streamOf(chunks))) out.push(ev)
  return out
}

describe('readEvents', () => {
  it('parses each event type', async () => {
    const out = await collect([
      'event: token\ndata: {"text":"Hi"}\n\n',
      'event: tool\ndata: {"tool":"get_day","summary":"today"}\n\n',
      'event: confirm\ndata: {"action_id":"a1","kind":"set_goal","summary":"Set a goal"}\n\n',
      'event: done\ndata: {"conversation_id":"c1","cap_reached":false}\n\n',
      'event: error\ndata: {"code":"busy","message":"x"}\n\n',
    ])
    expect(out.map((e) => e.type)).toEqual(['token', 'tool', 'confirm', 'done', 'error'])
    expect(out[2]).toMatchObject({ action: { action_id: 'a1', status: 'pending' } })
  })

  it('reassembles an event split across chunks and handles CRLF', async () => {
    const out = await collect(['event: tok', 'en\r\ndata: {"text":"a', 'b"}\r\n\r\nevent: token\ndata: {"text":"c"}\n\n'])
    expect(out).toEqual([
      { type: 'token', text: 'ab' },
      { type: 'token', text: 'c' },
    ])
  })

  it('skips events it does not know and broken JSON', async () => {
    const out = await collect([': keep-alive\n\n', 'event: ping\ndata: {}\n\n', 'event: token\ndata: {nope\n\n', 'event: token\ndata: {"text":"ok"}\n\n'])
    expect(out).toEqual([{ type: 'token', text: 'ok' }])
  })
})
