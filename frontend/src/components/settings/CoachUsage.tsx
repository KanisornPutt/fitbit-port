/* Settings -> Coach: how much the coach was used (R4-16), from the usage log: chats,
   morning digests and model turns per day for the last 14 days. Counts only, never text. */

import { useQuery } from '@tanstack/react-query'
import { fetchChatUsage, type UsageDay } from '../../lib/chatApi'
import { formatDay } from '../../lib/dates'
import { formatNumber, plural } from '../../lib/format'
import { ZoneRow } from './Zones'

export function usageTotals(days: UsageDay[]) {
  return days.reduce(
    (t, d) => ({
      chats: t.chats + d.chats,
      digests: t.digests + d.digests,
      notes: t.notes + (d.page_notes ?? 0),
      weekly: t.weekly + (d.weekly_reviews ?? 0),
      turns: t.turns + d.turns,
    }),
    { chats: 0, digests: 0, notes: 0, weekly: 0, turns: 0 },
  )
}

export function CoachUsage({ days = 14 }: { days?: number }) {
  const usage = useQuery({ queryKey: ['chat', 'usage', days], queryFn: () => fetchChatUsage(days) })
  if (usage.isLoading) return <p className="m-0 mt-4 text-sm text-fg-muted">Checking usage…</p>
  if (usage.isError || !usage.data) return <p className="m-0 mt-4 text-sm text-fg-muted">Usage isn't available right now.</p>

  const rows = [...usage.data.daily].sort((a, b) => b.date.localeCompare(a.date))
  const total = usageTotals(rows)
  const max = Math.max(1, ...rows.map((d) => d.turns))

  return (
    <ZoneRow
      as="section"
      aria-labelledby="coach-usage-h"
      className="mt-5 border-t border-border pt-4"
      left={
        <>
          <h3 id="coach-usage-h" className="m-0 font-semibold">
            Usage, last {days} days
          </h3>
          <p className="m-0 mt-1 text-sm text-fg-muted">
            {total.turns === 0
              ? 'Nothing used yet.'
              : `${plural(total.chats, 'chat')}, ${plural(total.digests, 'digest')}, ${plural(total.notes, 'page note')}${total.weekly ? `, ${plural(total.weekly, 'weekly review')}` : ''} and ${plural(total.turns, 'model turn')}. Counts only; no text is kept in this log.`}
          </p>
        </>
      }
      right={
        <>
          {total.turns > 0 && (
            <table className="mt-3 w-full border-collapse text-sm tabular-nums">
              <caption className="sr-only">Chats, digests, page notes and model turns per day</caption>
              <thead>
                <tr className="text-left text-fg-muted">
                  <th scope="col" className="py-1 pr-2 font-semibold">Day</th>
                  <th scope="col" className="px-2 py-1 text-right font-semibold">Chats</th>
                  <th scope="col" className="px-2 py-1 text-right font-semibold">Digests</th>
                  <th scope="col" className="px-2 py-1 text-right font-semibold">Page notes</th>
                  <th scope="col" className="py-1 pl-2 font-semibold">Model turns</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => (
                  <tr key={d.date} className="border-t border-border">
                    <th scope="row" className="py-1 pr-2 text-left font-normal">{formatDay(d.date)}</th>
                    <td className="px-2 py-1 text-right">{d.chats || '–'}</td>
                    <td className="px-2 py-1 text-right">{d.digests || '–'}</td>
                    <td className="px-2 py-1 text-right">{d.page_notes || '–'}</td>
                    <td className="py-1 pl-2">
                      <span className="flex items-center gap-2">
                        <span aria-hidden="true" className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-track">
                          <span className="block h-full rounded-full bg-main" style={{ width: `${(d.turns / max) * 100}%` }} />
                        </span>
                        <span className="w-8 text-right">{d.turns ? formatNumber(d.turns) : '–'}</span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      }
    />
  )
}
