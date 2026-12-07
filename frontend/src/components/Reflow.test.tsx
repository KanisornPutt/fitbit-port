import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// vitest runs from the frontend folder
const read = (p: string) => readFileSync(join(process.cwd(), 'src', p), 'utf8')

describe('pages reflow by the width they have (container queries)', () => {
  it('the shell makes the page area a size container', () => {
    expect(read('components/Shell.tsx')).toMatch(/className="@container [^"]*max-w-\[1180px\]/)
  })

  it.each(['pages/Today.tsx', 'pages/Journal.tsx', 'pages/Sleep.tsx', 'pages/Activity.tsx', 'pages/Vitals.tsx', 'pages/Insights.tsx', 'pages/Goals.tsx', 'pages/Settings.tsx'])(
    '%s decides its columns with @[…]: container variants, not window breakpoints',
    (file) => {
      const src = read(file)
      expect(src).toMatch(/@\[\d+px\]:/)
      expect(src).not.toMatch(/(?:^|[\s"'`])(?:min-\[1100px\]|lg|xl|2xl):(?:grid-cols|col-span|columns|sticky)/m)
    },
  )
})
