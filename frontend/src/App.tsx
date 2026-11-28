import { useState } from 'react'
import { Sidebar, type PageName } from './components/Sidebar'
import { TopBar } from './components/TopBar'
import { Activity } from './pages/Activity'
import { Goals } from './pages/Goals'
import { Insights } from './pages/Insights'
import { Journal } from './pages/Journal'
import { Settings } from './pages/Settings'
import { Sleep } from './pages/Sleep'
import { Today } from './pages/Today'
import { Vitals } from './pages/Vitals'

const PAGES: Record<PageName, () => React.ReactElement> = {
  Today,
  Journal,
  Sleep,
  Vitals,
  Activity,
  Insights,
  Goals,
  Settings,
}

function App() {
  const [page, setPage] = useState<PageName>('Today')
  const ActivePage = PAGES[page]

  return (
    <div className="flex min-h-screen bg-bg-page">
      <Sidebar page={page} onNavigate={setPage} />
      <div className="flex-1">
        <TopBar title={page} />
        <main>
          <ActivePage />
        </main>
      </div>
    </div>
  )
}

export default App
