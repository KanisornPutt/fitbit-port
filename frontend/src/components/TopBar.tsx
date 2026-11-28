/* Top bar: page title + current date + a 7-day strip, per
   docs/v.0.1/design-system.md's "Day strip" pattern (lives in the top bar,
   not inline in the page body). */

const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

function lastSevenDays(): Date[] {
  const days: Date[] = []
  const today = new Date()
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today)
    d.setDate(today.getDate() - i)
    days.push(d)
  }
  return days
}

export function TopBar({ title }: { title: string }) {
  const days = lastSevenDays()
  const today = new Date()

  return (
    <header className="flex items-center justify-between border-b border-border-card bg-bg-page px-8 py-5">
      <div>
        <h1 className="text-xl font-semibold text-text-primary">{title}</h1>
        <p className="text-sm text-text-muted">
          {today.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
        </p>
      </div>

      <div className="flex gap-1.5">
        {days.map((d) => {
          const isToday = d.toDateString() === today.toDateString()
          return (
            <div
              key={d.toISOString()}
              className={`flex w-10 flex-col items-center gap-0.5 rounded-lg border px-1.5 py-1.5 ${
                isToday ? 'border-accent bg-accent-soft' : 'border-border-card bg-bg-card'
              }`}
            >
              <span className="text-[10px] uppercase text-text-muted">{DAY_LETTERS[d.getDay()]}</span>
              <span className="font-mono text-xs text-text-primary">{d.getDate()}</span>
              <span className={`h-1 w-1 rounded-full ${isToday ? 'bg-accent' : 'bg-text-muted'}`} />
            </div>
          )
        })}
      </div>
    </header>
  )
}
