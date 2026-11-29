import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'
import '@testing-library/jest-dom/vitest'

afterEach(() => {
  cleanup()
})

// jsdom has no scrolling; the shell scrolls to top on route change.
window.scrollTo = () => {}
