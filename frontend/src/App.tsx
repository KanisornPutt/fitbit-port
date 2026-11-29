import { BrowserRouter } from 'react-router'
import { ThemeProvider } from './lib/theme'
import { AppRoutes } from './routes'

function App() {
  return (
    <ThemeProvider>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </ThemeProvider>
  )
}

export default App
