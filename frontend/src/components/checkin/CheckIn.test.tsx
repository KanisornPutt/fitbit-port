import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CheckIn } from './CheckIn'
import { TEST_OPTIONS, entry, mockJournalApi, renderWithProviders } from './testUtils'

const DATE = '2026-11-27'

function open(props: Partial<React.ComponentProps<typeof CheckIn>> = {}) {
  const onClose = vi.fn()
  const onSaved = vi.fn()
  renderWithProviders(<CheckIn date={DATE} onClose={onClose} onSaved={onSaved} {...props} />)
  return { onClose, onSaved }
}

const stepButton = (name: RegExp) => within(screen.getByRole('group', { name: 'Steps' })).getByRole('button', { name })
const mood = (label: string, n: number) => screen.getByRole('button', { name: `${label}, ${n} of 5` })

let scrollTo: ReturnType<typeof vi.fn>
beforeEach(() => {
  scrollTo = vi.fn()
  HTMLElement.prototype.scrollTo = scrollTo as unknown as typeof HTMLElement.prototype.scrollTo
})
afterEach(() => {
  vi.unstubAllGlobals()
  // biome-ignore lint/performance/noDelete: restoring the jsdom default
  delete (HTMLElement.prototype as { scrollTo?: unknown }).scrollTo
})

describe('CheckIn: rendering from the options endpoint', () => {
  it('renders the moods, tags, factors and habits the server sends, not a built-in list', async () => {
    mockJournalApi({
      options: {
        moods: TEST_OPTIONS.moods.map((m) => ({ ...m, label: `Level ${m.value}` })),
        mood_tags: { pleasant: ['serene'], unpleasant: ['gloomy'] },
        factors: [{ id: 'pets', label: 'Pets' }],
        habits: [{ id: 'gym', label: 'Gym session' }],
      },
    })
    open({ entry: entry({ date: DATE, mood_tags: [], factors: [] }) })
    expect(await screen.findByRole('button', { name: 'Level 3, 3 of 5' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Serene' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Gloomy' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pets' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Gym session' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Calm' })).not.toBeInTheDocument()
  })

  it('shows all 24 tags, 14 factors and 5 habits for the full vocabulary', async () => {
    mockJournalApi()
    open({ entry: entry({ date: DATE }) })
    await screen.findByRole('button', { name: 'Pleasant, 5 of 5' })
    // 4 other moods + 24 tags + 14 factors + 5 habits, none selected yet
    expect(screen.getAllByRole('button', { pressed: false })).toHaveLength(4 + 24 + 14 + 5)
    expect(screen.getByRole('button', { name: 'Food & drink' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Late meal' })).toBeInTheDocument()
  })

  it('says so, and offers no Save, when the options cannot load', async () => {
    mockJournalApi({ options: null })
    open()
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not load the check-in options/i)
    expect(screen.getByRole('button', { name: 'Save' })).toHaveAttribute('aria-disabled', 'true')
  })
})

describe('CheckIn: locking and unlocking (R2-01)', () => {
  it('starts with steps 2-4 locked and no error showing', async () => {
    mockJournalApi()
    open()
    await screen.findByRole('button', { name: 'Neutral, 3 of 5' })
    for (const name of [/Feelings/, /Factors/, /Note/]) expect(stepButton(name)).toHaveAttribute('aria-disabled', 'true')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Feelings, locked' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toHaveAttribute('aria-disabled', 'true')
  })

  it('only complains after the user tries to go past an empty mood', async () => {
    const { posts } = mockJournalApi()
    open()
    await screen.findByRole('button', { name: 'Neutral, 3 of 5' })
    fireEvent.click(stepButton(/Factors/))
    expect(screen.getByRole('alert')).toHaveTextContent('Pick a mood first')
    fireEvent.click(mood('Neutral', 3))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(posts).toHaveLength(0)
  })

  it('does not save without a mood', async () => {
    const { posts } = mockJournalApi()
    open()
    await screen.findByRole('button', { name: 'Neutral, 3 of 5' })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(posts).toHaveLength(0)
  })

  it('unlocks Feelings after the mood, then Factors, then Note via Skip', async () => {
    mockJournalApi()
    open()
    await screen.findByRole('button', { name: 'Neutral, 3 of 5' })
    fireEvent.click(mood('Mildly pleasant', 4))
    expect(stepButton(/Feelings/)).not.toHaveAttribute('aria-disabled')
    expect(stepButton(/Factors/)).toHaveAttribute('aria-disabled', 'true')

    fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
    expect(stepButton(/Factors/)).not.toHaveAttribute('aria-disabled')
    expect(stepButton(/Feelings/)).toHaveTextContent(/Feelings/)
    expect(stepButton(/Note/)).toHaveAttribute('aria-disabled', 'true')

    fireEvent.click(screen.getByRole('button', { name: 'Gym' }))
    expect(stepButton(/Note/)).not.toHaveAttribute('aria-disabled')
  })

  it('marks a step done with a visible word, not colour alone, and keeps choices when jumping back', async () => {
    mockJournalApi()
    open()
    await screen.findByRole('button', { name: 'Neutral, 3 of 5' })
    fireEvent.click(mood('Pleasant', 5))
    expect(stepButton(/Mood/)).toHaveTextContent('(done)')
    fireEvent.click(screen.getByRole('button', { name: 'Calm' }))
    fireEvent.click(stepButton(/Mood/))
    expect(mood('Pleasant', 5)).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Calm' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('scrolls Feelings into view once after the first mood pick, not again', async () => {
    mockJournalApi()
    open()
    await screen.findByRole('button', { name: 'Neutral, 3 of 5' })
    fireEvent.click(mood('Pleasant', 5))
    await waitFor(() => expect(scrollTo).toHaveBeenCalledTimes(1))
    fireEvent.click(mood('Unpleasant', 1))
    expect(scrollTo).toHaveBeenCalledTimes(1)
  })

  it('moves the focus to the section heading when a step is tapped', async () => {
    mockJournalApi()
    open({ entry: entry({ date: DATE }) })
    await screen.findByRole('button', { name: 'Neutral, 3 of 5' })
    fireEvent.click(stepButton(/Factors/))
    await waitFor(() => expect(document.activeElement).toHaveTextContent('What shaped your day?'))
  })
})

describe('CheckIn: mood orders and expands the feelings (R2-03)', () => {
  const headers = () => screen.getAllByRole('button', { expanded: undefined }).filter((b) => b.hasAttribute('aria-expanded'))

  it('Unpleasant: unpleasant first and open, pleasant collapsed', async () => {
    mockJournalApi()
    open()
    await screen.findByRole('button', { name: 'Neutral, 3 of 5' })
    fireEvent.click(mood('Unpleasant', 1))
    const [first, second] = headers()
    expect(first).toHaveTextContent('Unpleasant')
    expect(first).toHaveAttribute('aria-expanded', 'true')
    expect(second).toHaveTextContent('Pleasant')
    expect(second).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByRole('button', { name: 'Anxious' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Calm' })).not.toBeInTheDocument()
  })

  it('Mildly pleasant: pleasant first, both visible', async () => {
    mockJournalApi()
    open()
    await screen.findByRole('button', { name: 'Neutral, 3 of 5' })
    fireEvent.click(mood('Mildly pleasant', 4))
    const [first, second] = headers()
    expect(first).toHaveTextContent('Pleasant')
    expect(second).toHaveTextContent('Unpleasant')
    expect(screen.getByRole('button', { name: 'Calm' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Anxious' })).toBeInTheDocument()
  })

  it('Pleasant: unpleasant collapsed, yet still one tap away', async () => {
    mockJournalApi()
    open()
    await screen.findByRole('button', { name: 'Neutral, 3 of 5' })
    fireEvent.click(mood('Pleasant', 5))
    expect(screen.queryByRole('button', { name: 'Anxious' })).not.toBeInTheDocument()
    fireEvent.click(headers()[1])
    expect(screen.getByRole('button', { name: 'Anxious' })).toBeInTheDocument()
  })
})

describe('CheckIn: note prompt and saving', () => {
  it('builds the placeholder from the tag and factor, and never fills the note', async () => {
    mockJournalApi()
    open()
    await screen.findByRole('button', { name: 'Neutral, 3 of 5' })
    fireEvent.click(mood('Mildly unpleasant', 2))
    fireEvent.click(screen.getByRole('button', { name: 'Stressed' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
    expect(screen.getByLabelText('Your note')).toHaveAttribute('placeholder', "What's behind feeling stressed?")
    fireEvent.click(screen.getByRole('button', { name: 'Work' }))
    const note = screen.getByLabelText('Your note')
    expect(note).toHaveAttribute('placeholder', 'What made work stressful?')
    expect(note).toHaveValue('')
  })

  it('POSTs both arrays, the habits and the trimmed note, then closes', async () => {
    const { posts } = mockJournalApi()
    const { onClose, onSaved } = open()
    await screen.findByRole('button', { name: 'Neutral, 3 of 5' })
    fireEvent.click(mood('Mildly unpleasant', 2))
    fireEvent.click(screen.getByRole('button', { name: 'Tired' }))
    fireEvent.click(screen.getByRole('button', { name: 'Stressed' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('button', { name: 'Work' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sleep' }))
    fireEvent.click(screen.getByRole('button', { name: 'Caffeine' }))
    fireEvent.change(screen.getByLabelText('Your note'), { target: { value: '  Long day.  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(posts).toEqual([
      {
        date: DATE,
        felt_rating: 2,
        mood_tags: ['stressed', 'tired'],
        factors: ['sleep', 'work'],
        note: 'Long day.',
        caffeine: true,
        alcohol: false,
        late_meal: false,
        stress: false,
        gym: false,
      },
    ])
    expect(onClose).toHaveBeenCalled()
  })

  it('sends empty arrays, not missing keys, when only a mood is chosen', async () => {
    const { posts } = mockJournalApi()
    open()
    await screen.findByRole('button', { name: 'Neutral, 3 of 5' })
    fireEvent.click(mood('Neutral', 3))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0].mood_tags).toEqual([])
    expect(posts[0].factors).toEqual([])
    expect(posts[0]).toHaveProperty('note', '')
  })

  it('opens an existing entry filled in, and saves edits for that same date', async () => {
    const { posts } = mockJournalApi()
    open({ entry: entry({ date: DATE, felt_rating: 4, mood_tags: ['calm'], factors: ['work'], gym: true, note: 'Good day' }) })
    await screen.findByRole('button', { name: 'Neutral, 3 of 5' })
    expect(screen.getByRole('heading', { name: 'Edit Fri, Nov 27' })).toBeInTheDocument()
    expect(mood('Mildly pleasant', 4)).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Calm' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Work' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Gym' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('Your note')).toHaveValue('Good day')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ date: DATE, felt_rating: 4, mood_tags: ['calm'], factors: ['work'], gym: true, note: 'Good day' })
  })

  it('starts on Feelings when opened from the Today card with a mood', async () => {
    mockJournalApi()
    open({ initialMood: 5 })
    await screen.findByRole('button', { name: 'Neutral, 3 of 5' })
    expect(mood('Pleasant', 5)).toHaveAttribute('aria-pressed', 'true')
    expect(stepButton(/Feelings/)).toHaveAttribute('aria-current', 'step')
  })

  it('shows a retryable error when saving fails', async () => {
    mockJournalApi()
    const base = globalThis.fetch as unknown as (u: string, i?: RequestInit) => Promise<unknown>
    vi.stubGlobal('fetch', (u: string, i?: RequestInit) => (i?.method === 'POST' ? Promise.resolve({ ok: false }) : base(u, i)))
    const { onClose } = open()
    await screen.findByRole('button', { name: 'Neutral, 3 of 5' })
    fireEvent.click(mood('Neutral', 3))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Could not save. Try again.')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes on Escape and the close button', async () => {
    mockJournalApi()
    const { onClose } = open()
    await screen.findByRole('button', { name: 'Neutral, 3 of 5' })
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Close check-in without saving' }))
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})

describe('CheckIn: current step follows scroll position', () => {
  it('marks the step in view with aria-current="step"', async () => {
    type Cb = (entries: unknown[]) => void
    const observers: { cb: Cb; targets: Element[] }[] = []
    class FakeIO {
      cb: Cb
      targets: Element[] = []
      constructor(cb: Cb) {
        this.cb = cb
        observers.push(this)
      }
      observe(el: Element) {
        this.targets.push(el)
      }
      disconnect() {}
      unobserve() {}
    }
    vi.stubGlobal('IntersectionObserver', FakeIO)
    mockJournalApi()
    open({ entry: entry({ date: DATE }) })
    await screen.findByRole('button', { name: 'Neutral, 3 of 5' })
    expect(stepButton(/Mood/)).toHaveAttribute('aria-current', 'step')

    const io = observers[observers.length - 1]
    const sec3 = io.targets.find((t) => (t as HTMLElement).dataset.sec === '3')!
    const inView = (target: Element, ratio: number) => ({
      target,
      isIntersecting: ratio > 0,
      intersectionRatio: ratio,
      intersectionRect: { height: ratio * 100 },
      rootBounds: { height: 400 },
    })
    io.cb([inView(io.targets.find((t) => (t as HTMLElement).dataset.sec === '1')!, 0), inView(sec3, 0.8)])
    await waitFor(() => expect(stepButton(/Factors/)).toHaveAttribute('aria-current', 'step'))
    expect(stepButton(/Mood/)).not.toHaveAttribute('aria-current')
  })
})
