import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/setupTests.ts'],
    // Playwright's end-to-end specs (e2e/) run with `make e2e`, not here.
    include: ['src/**/*.test.{ts,tsx}'],
  },
})
