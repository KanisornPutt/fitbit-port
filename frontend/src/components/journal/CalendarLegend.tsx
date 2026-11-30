import { MoodFace } from '../checkin/MoodFace'
import { moodLabel } from '../checkin/logic'
import type { JournalOptions } from '../../lib/api'

/** Legend for the journal calendar: five faces, plus what "today" and "selected" look like. */
export function CalendarLegend({ options }: { options: JournalOptions | null }) {
  const levels = options?.moods.map((m) => m.value) ?? [1, 2, 3, 4, 5]
  return (
    <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-2 p-0">
      {levels.map((l) => (
        <li key={l} className="inline-flex items-center gap-1.5">
          <MoodFace level={l} size={20} />
          {moodLabel(options, l)}
        </li>
      ))}
      <li className="inline-flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className="inline-block h-[18px] w-[18px] rounded-[4px] border border-rule"
          style={{ background: 'repeating-linear-gradient(135deg, var(--surface) 0 3px, var(--main-tint) 3px 5px)', boxShadow: 'inset 0 0 0 5px var(--ink-text)' }}
        />
        Today
      </li>
      <li className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="inline-block h-[18px] w-[18px] rounded-[4px] border border-main-text bg-main-tint shadow-[inset_0_0_0_2px_var(--main-text)]" />
        Selected
      </li>
    </ul>
  )
}
