/* The Journal page's story headline and lede, built from the last 7 days of
   entries (R2-07). Pure: labels come in through `labels`. */

import type { JournalEntry } from '../../lib/api'
import { formatDay } from '../../lib/dates'

export type Segment = string | { em: string } | { b: string }

export type StoryLabels = {
  mood: (rating: number) => string
  factor: (id: string) => string
}

const COUNT_WORDS: Record<number, string> = { 2: 'twice', 3: 'three times', 4: 'four times', 5: 'five times', 6: 'six times', 7: 'seven times' }

/** `weekKeys` are the 7 date keys, oldest first, ending today. */
export function buildJournalStory(
  entries: Record<string, JournalEntry | undefined>,
  weekKeys: string[],
  labels: StoryLabels,
): { headline: Segment[]; lede: Segment[] } {
  const today = weekKeys[weekKeys.length - 1]
  const logged = weekKeys.filter((k) => entries[k])
  if (!logged.length) {
    return {
      headline: ['A blank week. ', { em: 'Log today' }, ' to start the story'],
      lede: ['Nothing logged in the last 7 days.'],
    }
  }

  const ratingOf = (k: string) => (entries[k] as JournalEntry).felt_rating
  const byRating: Record<number, number> = {}
  for (const k of logged) byRating[ratingOf(k)] = (byRating[ratingOf(k)] ?? 0) + 1
  const top = Object.keys(byRating)
    .map(Number)
    .sort((a, b) => byRating[b] - byRating[a] || b - a)[0]

  const factorCount: Record<string, number> = {}
  for (const k of logged) for (const f of entries[k]?.factors ?? []) factorCount[f] = (factorCount[f] ?? 0) + 1
  const topFactor = Object.keys(factorCount).sort((a, b) => factorCount[b] - factorCount[a])[0]

  const headline: Segment[] = ['Mostly ', { em: labels.mood(top).toLowerCase() }, ' this week']
  if (topFactor && factorCount[topFactor] >= 2) {
    headline.push(' — ', { em: labels.factor(topFactor).toLowerCase() }, ` came up ${COUNT_WORDS[factorCount[topFactor]] ?? `${factorCount[topFactor]} times`}`)
  }

  const best = logged.reduce((a, b) => (ratingOf(b) > ratingOf(a) ? b : a))
  const worst = logged.reduce((a, b) => (ratingOf(b) < ratingOf(a) ? b : a))
  const lede: Segment[] = [
    { b: `${logged.length} of 7` },
    ' days logged. ',
  ]
  if (ratingOf(best) === ratingOf(worst)) {
    lede.push(`Every logged day felt ${labels.mood(ratingOf(best)).toLowerCase()}.`)
  } else {
    lede.push(
      'Brightest day was ',
      { b: formatDay(best) },
      ` (${labels.mood(ratingOf(best)).toLowerCase()}); the toughest was `,
      { b: formatDay(worst) },
      ` (${labels.mood(ratingOf(worst)).toLowerCase()}).`,
    )
  }
  if (!entries[today]) lede.push(" Today isn't logged yet.")
  return { headline, lede }
}
