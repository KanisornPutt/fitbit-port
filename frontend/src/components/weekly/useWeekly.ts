/* 0.12.2 Part B: the weekly review state, shared by the Insights card, Today's line and
   Settings. While a review is being written it re-reads every few seconds. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type WeeklyState, fetchWeekly, runWeeklyNow, updateWeeklySettings } from '../../lib/api'

export const WEEKLY_KEY = ['coach', 'weekly'] as const

/** An older server (or an unexpected reply) has no weekly review: treat it as absent. */
function valid(d: unknown): d is WeeklyState {
  return !!d && typeof d === 'object' && Array.isArray((d as WeeklyState).previous) && typeof (d as WeeklyState).enabled === 'boolean'
}

export function useWeekly() {
  return useQuery({
    queryKey: WEEKLY_KEY,
    queryFn: async () => {
      const d = await fetchWeekly()
      if (!valid(d)) throw new Error('No weekly review on this server')
      return d
    },
    refetchInterval: (q) => ((q.state.data as WeeklyState | undefined)?.running ? 4000 : false),
  })
}

export function useWeeklyRun() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: runWeeklyNow,
    onSuccess: (data) => client.setQueryData(WEEKLY_KEY, data),
  })
}

export function useWeeklySettings() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: updateWeeklySettings,
    onSuccess: (data) => client.setQueryData(WEEKLY_KEY, data),
  })
}

/** The review text as a recap paragraph and its "- " lines. Line by line, so a review with
    no recap (it starts with "- ") or with extra blank lines still splits the right way. */
export function splitReview(text: string): { recap: string; lines: string[] } {
  const recap: string[] = []
  const lines: string[] = []
  for (const raw of text.split('\n')) {
    const l = raw.trim()
    if (l.startsWith('- ')) lines.push(l.slice(2).trim())
    else if (l && lines.length === 0) recap.push(l)
  }
  return { recap: recap.join(' '), lines }
}
