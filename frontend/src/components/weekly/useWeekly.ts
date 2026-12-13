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

/** The review text as a recap paragraph and its "- " lines. */
export function splitReview(text: string): { recap: string; lines: string[] } {
  const [recap = '', rest = ''] = text.split(/\n\s*\n/, 2)
  const lines = rest
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('- '))
    .map((l) => l.slice(2))
  return { recap: recap.trim(), lines }
}
