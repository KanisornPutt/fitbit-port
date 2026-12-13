/* One URL per page. The shell (components/Shell.tsx) renders the sidebar,
   the phone tab bar and the current page via <Outlet>. `/` and unknown
   paths redirect to /today. */

import { MotionPage } from './components/Motion'
import { type ComponentType, lazy, Suspense } from 'react'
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

// Dev builds only (release 0.12.1, D-B2): the Motion preview. In a production build DEV is the
// constant false, so this import and its chunk are dropped.
const MotionPreview = import.meta.env.DEV ? lazy(() => import('./pages/dev/MotionPreview')) : null

const NO_ENTRANCE = new Set(['/settings', '/coach'])

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<Navigate to={DEFAULT_PATH} replace />} />
        {NAV.map(({ path }) => {
          const Component = COMPONENTS[path]
          // Release 0.10: first-view entrance on the data pages; Settings and Coach stay instant.
          const element = NO_ENTRANCE.has(path) ? <Component /> : <MotionPage key={path} id={path}><Component /></MotionPage>
          return <Route key={path} path={path} element={element} />
        })}
        {MotionPreview && (
          <Route
            path="/dev/motion"
            element={
              <Suspense fallback={null}>
                <MotionPreview />
              </Suspense>
            }
          />
        )}
        <Route path="*" element={<Navigate to={DEFAULT_PATH} replace />} />
      </Route>
    </Routes>
  )
}
