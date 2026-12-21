/** Registers public/sw.js (R14-A07): an offline page when the server can't be reached, and
 *  nothing else. Only in a production build (the Vite dev server and `make demo` never get
 *  one, so development always sees fresh files). */
export function registerServiceWorker(env: { PROD: boolean } = import.meta.env): boolean {
  if (!env.PROD || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* No offline page then; the app itself works the same. */
    })
  })
  return true
}
