import { act, render } from '@testing-library/react'
import { useState } from 'react'
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { usePageScroll } from './scrollMemory'

function Frame() {
  const location = useLocation()
  usePageScroll(location.pathname)
  return null
}

// A page that draws its card a moment after it opens, like a page waiting for its data.
let reveal: () => void = () => {}
function LatePage() {
  const [shown, setShown] = useState(false)
  reveal = () => setShown(true)
  return shown ? <div id="steps">Steps card</div> : <p>Loading</p>
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('usePageScroll', () => {
  it('opens a link with #id at that card once the page has drawn it', async () => {
    // The card starts 300px down the page; scrolling it into view brings it to the top.
    let top = 300
    const into = vi.fn(() => {
      top = 0
    })
    Element.prototype.scrollIntoView = into
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => ({ top }) as DOMRect)
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 16))
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
    const { getByText } = render(
      <MemoryRouter initialEntries={['/today']}>
        <Frame />
        <Routes>
          <Route path="/today" element={<Link to="/activity#steps">go</Link>} />
          <Route path="/activity" element={<LatePage />} />
        </Routes>
      </MemoryRouter>,
    )
    await act(async () => getByText('go').click())
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(into).not.toHaveBeenCalled()
    await act(async () => reveal())
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(into).toHaveBeenCalledTimes(1)
    expect(into.mock.instances[0]).toHaveProperty('id', 'steps')
  })

  it('opens a plain link at the top', async () => {
    const into = vi.fn()
    Element.prototype.scrollIntoView = into
    const to = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    const { getByText } = render(
      <MemoryRouter initialEntries={['/today']}>
        <Frame />
        <Routes>
          <Route path="/today" element={<Link to="/activity">go</Link>} />
          <Route path="/activity" element={<div id="steps" />} />
        </Routes>
      </MemoryRouter>,
    )
    to.mockClear()
    await act(async () => getByText('go').click())
    expect(to).toHaveBeenCalledWith(0, 0)
    expect(into).not.toHaveBeenCalled()
  })
})
