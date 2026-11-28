import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { MonthCalendar, startOfMonth } from '../components/Calendar'
import { Card, SectionLabel, StatCard } from '../components/ui'
import { fetchSleep, type SleepSummary } from '../lib/api'
import { sleepColorForDuration, sleepLabelForDuration } from '../lib/calendarColors'

function formatTimeOfDay(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

function dateKey(d: Date): string {
  // Local date, matching the backend's local night_date (toISOString is UTC
  // and would shift the key a day back before 07:00 in Asia/Bangkok).
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function Sleep() {
  const [month, setMonth] = useState(() => startOfMonth(new Date()))
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const { data, isLoading, isError } = useQuery({ queryKey: ['sleep', 365], queryFn: () => fetchSleep(365) })

  const sessionByDate: Record<string, SleepSummary> = {}
  for (const session of data?.sessions ?? []) {
    const key = session.night_date
    const existing = sessionByDate[key]
    if (!existing || session.duration_minutes > existing.duration_minutes) {
      sessionByDate[key] = session
    }
  }
  const durationByDate: Record<string, number> = Object.fromEntries(
    Object.entries(sessionByDate).map(([key, session]) => [key, session.duration_minutes]),
  )

  const goal = data?.goal_minutes_per_night ?? 480

  const weekPoints = Array.from({ length: 7 }, (_, i) => {
    const d = new Date()
    d.setDate(d.getDate() - (6 - i))
    const key = dateKey(d)
    return { date: key, value: durationByDate[key] ?? null }
  })

  const selectedSession = selectedDate ? sessionByDate[selectedDate] : undefined

  return (
    <div className="space-y-6 p-8">
      {isLoading && <p className="text-sm text-text-muted">Loading sleep data...</p>}
      {isError && <p className="text-sm text-status-red">Could not load sleep data.</p>}

      {data && (
        <>
          <Card>
            <SectionLabel>This week's sleep</SectionLabel>
            <p className="mb-1 font-mono text-xs text-text-muted">
              7d avg {data.avg_duration_minutes_7d ?? '—'} min · goal {goal} min
            </p>
            <ResponsiveContainer width="100%" height={100}>
              <LineChart data={weekPoints}>
                <XAxis dataKey="date" tick={false} />
                <YAxis width={40} tick={{ fontSize: 10, fill: 'var(--color-text-muted)' }} />
                <Tooltip
                  contentStyle={{
                    background: 'var(--color-bg-card)',
                    border: '1px solid var(--color-border-card)',
                    color: 'var(--color-text-primary)',
                  }}
                />
                <Line type="monotone" dataKey="value" stroke="var(--color-ring-sleep)" strokeWidth={2} connectNulls={false} />
              </LineChart>
            </ResponsiveContainer>
          </Card>

          <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
            <Card>
              <SectionLabel>History</SectionLabel>
              <MonthCalendar
                month={month}
                onMonthChange={setMonth}
                colorFor={(key) => sleepColorForDuration(durationByDate[key], goal)}
                labelFor={(key) => sleepLabelForDuration(durationByDate[key], goal)}
                titleFor={(key) =>
                  durationByDate[key] !== undefined ? `${Math.round(durationByDate[key])} min` : 'No session'
                }
                onDayClick={setSelectedDate}
                selectedDate={selectedDate}
              />
            </Card>

            <Card>
              <SectionLabel>Selected night</SectionLabel>
              {!selectedDate && <p className="text-sm text-text-muted">Tap a day to see details.</p>}
              {selectedDate && selectedSession === undefined && (
                <p className="text-sm text-text-muted">No sleep session recorded for {selectedDate}.</p>
              )}
              {selectedDate && selectedSession !== undefined && (
                <div>
                  <div className="font-mono text-2xl text-text-primary">
                    {Math.round(selectedSession.asleep_minutes ?? selectedSession.duration_minutes)}
                    <span className="ml-1 text-sm font-normal text-text-muted">
                      {selectedSession.asleep_minutes !== null ? 'min asleep' : 'min'}
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-text-muted">{selectedDate}</div>

                  <div className="mt-3 space-y-1.5 border-t border-border-card pt-3 text-sm">
                    {selectedSession.time_to_bed && (
                      <div className="flex justify-between">
                        <span className="text-text-muted">Time to bed</span>
                        <span className="font-mono text-text-primary">{formatTimeOfDay(selectedSession.time_to_bed)}</span>
                      </div>
                    )}
                    {selectedSession.time_in_bed_minutes !== null && (
                      <div className="flex justify-between">
                        <span className="text-text-muted">Time in bed</span>
                        <span className="font-mono text-text-primary">
                          {Math.round(selectedSession.time_in_bed_minutes)} min
                          <span className="ml-1 text-text-muted">
                            vs. {Math.round(selectedSession.asleep_minutes ?? selectedSession.duration_minutes)} asleep
                          </span>
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span className="text-text-muted">Interruptions</span>
                      <span className="font-mono text-text-primary">
                        {selectedSession.interruptions.count === 0
                          ? 'None'
                          : `${selectedSession.interruptions.count} · ${Math.round(selectedSession.interruptions.duration_minutes)} min`}
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </Card>
          </div>

          <div className="grid gap-4 sm:grid-cols-4">
            <StatCard label="Avg duration (7d)" value={data.avg_duration_minutes_7d ?? '—'} unit="min" />
            <StatCard label="Avg duration (28d)" value={data.avg_duration_minutes_28d ?? '—'} unit="min" />
            <StatCard label="Sleep debt (7d)" value={data.sleep_debt_minutes_7d ?? '—'} unit="min" />
            <StatCard label="Bedtime consistency" value={data.bedtime_consistency_stddev_minutes_7d ?? '—'} unit="min stddev" />
          </div>

          <Card>
            <SectionLabel>Recent sessions</SectionLabel>
            {data.sessions.length === 0 && <p className="text-sm text-text-muted">No sleep sessions synced yet.</p>}
            <div>
              {data.sessions.slice(0, 10).map((session) => (
                <div key={session.id} className="border-b border-border-card py-2 text-sm last:border-0">
                  <div className="font-mono text-text-primary">
                    {new Date(`${session.night_date}T12:00:00`).toLocaleDateString()} · {Math.round(session.duration_minutes)} min
                  </div>
                  <div className="text-xs text-text-muted">
                    {Object.entries(session.stage_minutes)
                      .map(([stage, minutes]) => `${stage} ${Math.round(minutes)}m`)
                      .join(' · ')}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </>
      )}
    </div>
  )
}
