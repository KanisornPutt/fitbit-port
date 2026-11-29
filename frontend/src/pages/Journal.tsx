import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { MonthCalendar, monthRange, startOfMonth } from '../components/Calendar'
import { JournalForm } from '../components/JournalForm'
import { Card, Masthead, SectionLabel } from '../components/ui'
import { fetchJournalRange } from '../lib/api'
import { journalColorForRating, journalLabelForRating } from '../lib/calendarColors'
import { localDateKey as dateKey } from '../lib/dates'

function lastNDaysRange(n: number): { start: string; end: string } {
  const end = new Date()
  const start = new Date()
  start.setDate(end.getDate() - (n - 1))
  return { start: dateKey(start), end: dateKey(end) }
}

export function Journal() {
  const [month, setMonth] = useState(() => startOfMonth(new Date()))
  const [selectedDate, setSelectedDate] = useState<string | null>(dateKey(new Date()))

  const { start, end } = monthRange(month)
  const monthQuery = useQuery({
    queryKey: ['journal', 'range', start, end],
    queryFn: () => fetchJournalRange(start, end),
  })

  const week = lastNDaysRange(7)
  const weekQuery = useQuery({
    queryKey: ['journal', 'range', week.start, week.end],
    queryFn: () => fetchJournalRange(week.start, week.end),
  })

  const entriesByDate = Object.fromEntries((monthQuery.data?.entries ?? []).map((e) => [e.date, e]))
  const weekByDate = Object.fromEntries((weekQuery.data?.entries ?? []).map((e) => [e.date, e]))

  const weekPoints = Array.from({ length: 7 }, (_, i) => {
    const d = new Date()
    d.setDate(d.getDate() - (6 - i))
    const key = dateKey(d)
    return { date: key, value: weekByDate[key]?.felt_rating ?? null }
  })
  const ratedDays = weekPoints.filter((p) => p.value !== null)
  const weekAvg = ratedDays.length
    ? ratedDays.reduce((sum, p) => sum + (p.value as number), 0) / ratedDays.length
    : null

  return (
    <div className="space-y-6">
      <Masthead kicker="Field notes · Journal" title="Journal" />
      <Card>
        <SectionLabel>This week's mood</SectionLabel>
        <p className="mb-1 font-heading text-sm text-fg-muted">7d avg {weekAvg !== null ? weekAvg.toFixed(1) : '—'} / 5</p>
        <ResponsiveContainer width="100%" height={100}>
          <LineChart data={weekPoints}>
            <XAxis dataKey="date" tick={false} />
            <YAxis domain={[1, 5]} width={30} tick={{ fontSize: 12, fill: 'var(--fg-muted)' }} />
            <Tooltip
              contentStyle={{
                background: 'var(--surface)',
                border: '1px solid var(--border)',
                color: 'var(--fg)',
              }}
            />
            <Line type="monotone" dataKey="value" stroke="var(--main)" strokeWidth={2} connectNulls={false} />
          </LineChart>
        </ResponsiveContainer>
      </Card>

      <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
        <Card>
          <SectionLabel>History</SectionLabel>
          {monthQuery.isLoading && <p className="text-sm text-fg-muted">Loading…</p>}
          {monthQuery.isError && <p className="text-sm text-attention-text">Could not load journal history.</p>}
          <MonthCalendar
            month={month}
            onMonthChange={setMonth}
            colorFor={(key) => journalColorForRating(entriesByDate[key]?.felt_rating)}
            labelFor={(key) => journalLabelForRating(entriesByDate[key]?.felt_rating)}
            titleFor={(key) =>
              entriesByDate[key] ? `Felt ${entriesByDate[key].felt_rating}/5` : 'No entry'
            }
            onDayClick={setSelectedDate}
            selectedDate={selectedDate}
          />
        </Card>

        {selectedDate && (
          // Remount once the month's entries have actually loaded (not just when
          // selectedDate changes) so a pre-existing entry's fields aren't missed
          // because the query hadn't resolved yet when the form first mounted.
          <JournalForm
            key={`${selectedDate}-${monthQuery.isSuccess}`}
            date={selectedDate}
            initialEntry={entriesByDate[selectedDate]}
          />
        )}
      </div>
    </div>
  )
}
