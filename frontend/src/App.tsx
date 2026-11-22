import { useState } from 'react'
import { Activity } from './pages/Activity'
import { Insights } from './pages/Insights'
import { Settings } from './pages/Settings'
import { Sleep } from './pages/Sleep'
import { Today } from './pages/Today'
import { Vitals } from './pages/Vitals'

const PAGES = {
  Today,
  Sleep,
  Vitals,
  Activity,
  Insights,
  Settings,
} as const

type PageName = keyof typeof PAGES

function App() {
  const [page, setPage] = useState<PageName>('Today')
  const ActivePage = PAGES[page]

  return (
    <div className="min-h-screen">
      <nav className="flex gap-4 border-b p-4">
        {Object.keys(PAGES).map((name) => (
          <button
            key={name}
            type="button"
            onClick={() => setPage(name as PageName)}
            className={name === page ? 'font-semibold' : 'text-gray-500'}
          >
            {name}
          </button>
        ))}
      </nav>
      <ActivePage />
    </div>
  )
}

export default App
