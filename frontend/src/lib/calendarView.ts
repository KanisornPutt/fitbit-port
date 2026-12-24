/* The Sleep calendar's Hours / Score switch, remembered in this browser (backlog 33, D-V9). */

const KEY = 'fp.sleep.calendar'

export type SleepCalendarView = 'hours' | 'score'

export function readSleepCalendarView(): SleepCalendarView {
  try {
    return localStorage.getItem(KEY) === 'hours' ? 'hours' : 'score'
  } catch {
    return 'score'
  }
}

export function writeSleepCalendarView(view: SleepCalendarView): void {
  try {
    localStorage.setItem(KEY, view)
  } catch {
    /* private mode / quota: the choice just isn't remembered */
  }
}
