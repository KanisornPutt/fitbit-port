/* The loading screen (requirements-loading-screen.md, LS-01): the logo's two leaves grow
   from the stem while the app's script is still on its way. vite.config.ts puts it inside
   #root in index.html, so it needs no script, stylesheet or font; React replaces it on the
   first render. Pages then show their own skeletons while their data loads.

   DOM-free, like themeConfig.ts, because vite.config.ts imports it. The background comes from
   themeBootStyle(). Leaf paths are the same as components/Logo.tsx. */

export const SPLASH_LOOP_MS = 2200

export function bootSplashStyle(): string {
  const loop = `${SPLASH_LOOP_MS}ms cubic-bezier(.2,.7,.2,1) infinite`
  return (
    `#boot-splash{position:fixed;inset:0;display:flex;align-items:center;justify-content:center}` +
    `#boot-splash path{transform-origin:50px 80px}` +
    `#boot-splash .l{animation:boot-l ${loop}}#boot-splash .r{animation:boot-r ${loop}}` +
    `@keyframes boot-l{0%,100%{transform:rotate(38deg) scale(.1);opacity:0}28%,72%{transform:none;opacity:1}}` +
    `@keyframes boot-r{0%,10%,100%{transform:rotate(-38deg) scale(.1);opacity:0}38%,72%{transform:none;opacity:1}}` +
    `@media (prefers-reduced-motion:reduce){#boot-splash path{animation:none!important}}`
  )
}

export function bootSplashMarkup(): string {
  return (
    `<div id="boot-splash" role="status" aria-label="Loading">` +
    `<svg width="168" height="168" viewBox="0 0 100 100" aria-hidden="true">` +
    `<defs><linearGradient id="boot-leaf" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4fb684"/><stop offset="1" stop-color="#226f54"/></linearGradient></defs>` +
    `<path class="l" d="M48 80 C20 66 14 42 27 24 C42 30 49 52 48 80Z" fill="url(#boot-leaf)"/>` +
    `<path class="r" d="M52 80 C80 66 86 42 73 24 C58 30 51 52 52 80Z" fill="#87c38f"/>` +
    `</svg></div>`
  )
}

/** Move the built stylesheet from <head> to after #root, so the loading screen can paint
    before it arrives. The app's module script still waits for it, so nothing shows unstyled. */
export function stylesheetAfterSplash(html: string): string {
  const links: string[] = []
  const rest = html.replace(/[ \t]*<link rel="stylesheet"[^>]*href="\/assets\/[^>]*>\n?/g, (m) => {
    links.push(m.trim())
    return ''
  })
  return links.length ? rest.replace('</body>', `  ${links.join('\n    ')}\n  </body>`) : html
}
