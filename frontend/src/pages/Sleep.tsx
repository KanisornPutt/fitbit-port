import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { MonthCalendar, startOfMonth } from '../components/Calendar'
import { TrendChart } from '../components/Chart'
import { Card, Masthead, SectionLabel, StatCard } from '../components/ui'
import { fetchSleep, type SleepSummary } from '../lib/api'
import { sleepColorForDuration, sleepLabelForDuration } from '../lib/calendarColors'
import { localDateKey as dateKey, formatClock, formatDay } from '../lib/dates'
import { formatDuration } from '../lib/duration'

const orDash = (minutes: number | null) => (minutes === null ? '—' : formatDuration(minutes))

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
    <div className="space-y-6">
      <Masthead kicker="Field notes · Sleep" title="Sleep" />
      {isLoading && <p className="text-sm text-fg-muted">Loading sleep data...</p>}
      {isError && <p className="text-sm text-attention-text">Could not load sleep data.</p>}

      {data && (
        <>
          <Card>
            <SectionLabel>This week's sleep</SectionLabel>
            <p className="mb-2 text-sm text-fg-muted">
              7-day avg {orDash(data.avg_duration_minutes_7d)} · goal {formatDuration(goal)}
            </p>
            <TrendChart
              data={weekPoints}
              series={[{ key: 'value', label: 'Sleep', metric: 'sleep', kind: 'bar' }]}
              unit="hours"
              ariaLabel="Hours of sleep for each of the past seven nights, against the goal"
              formatValue={formatDuration}
              formatTick={(v) => `${v / 60}h`}
              yTicks={[0, 120, 240, 360, 480, 600]}
              goal={{ value: goal, label: `goal ${formatDuration(goal)}` }}
            />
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
                  durationByDate[key] !== undefined ? formatDuration(durationByDate[key]) : 'No session'
                }
                onDayClick={setSelectedDate}
                selectedDate={selectedDate}
              />
            </Card>

            <Card>
              <SectionLabel>Selected night</SectionLabel>
              {!selectedDate && <p className="text-sm text-fg-muted">Tap a day to see details.</p>}
              {selectedDate && selectedSession === undefined && (
                <p className="text-sm text-fg-muted">No sleep session recorded for {formatDay(selectedDate)}.</p>
              )}
              {selectedDate && selectedSession !== undefined && (
                <div>
                  <div className="font-heading text-2xl text-fg">
                    {formatDuration(selectedSession.asleep_minutes ?? selectedSession.duration_minutes)}
                    {selectedSession.asleep_minutes !== null && (
                      <span className="ml-1 text-sm font-normal text-fg-muted">asleep</span>
                    )}
                  </div>
                  <div className="mt-1 text-sm text-fg-muted">{formatDay(selectedDate)}</div>

                  <div className="mt-3 space-y-1.5 border-t border-border pt-3 text-sm">
                    {selectedSession.time_to_bed && (
                      <div className="flex justify-between">
                        <span className="text-fg-muted">Time to bed</span>
                        <span className="font-heading text-fg">{formatClock(selectedSession.time_to_bed)}</span>
                      </div>
                    )}
                    {selectedSession.time_in_bed_minutes !== null && (
                      <div className="flex justify-between">
                        <span className="text-fg-muted">Time in bed</span>
                        <span className="font-heading text-fg">
                          {formatDuration(selectedSession.time_in_bed_minutes)}
                          <span className="ml-1 text-fg-muted">
                            vs. {formatDuration(selectedSession.asleep_minutes ?? selectedSession.duration_minutes)} asleep
                          </span>
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span className="text-fg-muted">Interruptions</span>
                      <span className="font-heading text-fg">
                        {selectedSession.interruptions.count === 0
                          ? 'None'
                          : `${selectedSession.interruptions.count} · ${formatDuration(selectedSession.interruptions.duration_minutes)}`}
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </Card>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Avg duration (7d)" value={orDash(data.avg_duration_minutes_7d)} />
            <StatCard label="Avg duration (28d)" value={orDash(data.avg_duration_minutes_28d)} />
            <StatCard label="Sleep debt (7d)" value={orDash(data.sleep_debt_minutes_7d)} />
            <StatCard
              label="Bedtime consistency"
              value={data.bedtime_consistency_stddev_minutes_7d === null ? '—' : `±${formatDuration(data.bedtime_consistency_stddev_minutes_7d)}`}
            />
          </div>

          <Card>
            <SectionLabel>Recent sessions</SectionLabel>
            {data.sessions.length === 0 && <p className="text-sm text-fg-muted">No sleep sessions synced yet.</p>}
            <div>
              {data.sessions.slice(0, 10).map((session) => (
                <div key={session.id} className="border-b border-border py-2 text-sm last:border-0">
                  <div className="font-heading text-fg">
                    {formatDay(session.night_date)} · {formatDuration(session.duration_minutes)}
                  </div>
                  <div className="text-sm text-fg-muted">
                    {Object.entries(session.stage_minutes)
                      .map(([stage, minutes]) => `${stage} ${formatDuration(minutes)}`)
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
