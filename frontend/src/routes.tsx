/* One URL per page. The shell (components/Shell.tsx) renders the sidebar,
   the phone tab bar and the current page via <Outlet>. `/` and unknown
   paths redirect to /today. */

import type { ComponentType } from 'react'
import { Navigate, Route, Routes } from 'react-router'
import { Shell } from './components/Shell'
import { DEFAULT_PATH, NAV } from './nav'
import { Activity } from './pages/Activity'
import { Coach } from './pages/Coach'
import { Goals } from './pages/Goals'
import { Insights } from './pages/Insights'
import { Journal } from './pages/Journal'
import { Settings } from './pages/Settings'
import { Sleep } from './pages/Sleep'
import { Today } from './pages/Today'
import { Vitals } from './pages/Vitals'

const COMPONENTS: Record<string, ComponentType> = {
  '/today': Today,
  '/journal': Journal,
  '/coach': Coach,
  '/sleep': Sleep,
  '/vitals': Vitals,
  '/activity': Activity,
  '/insights': Insights,
  '/goals': Goals,
  '/settings': Settings,
}

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<Navigate to={DEFAULT_PATH} replace />} />
        {NAV.map(({ path }) => {
          const Component = COMPONENTS[path]
          return <Route key={path} path={path} element={<Component />} />
        })}
        <Route path="*" element={<Navigate to={DEFAULT_PATH} replace />} />
      </Route>
    </Routes>
  )
}
