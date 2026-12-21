import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { themeBootScript, themeBootStyle } from './src/lib/themeConfig.ts'

/* Inline the theme boot script into <head> so data-theme is set before first
   paint (no flash). The script is generated from src/lib/themeConfig.ts, so
   the Auto switch hours live in one place. */
function themeBoot(): Plugin {
  return {
    name: 'fp-theme-boot',
    transformIndexHtml: (html) => html.replace('<!-- theme-boot -->', `<script>${themeBootScript()}</script><style>${themeBootStyle()}</style>`),
  }
}

// Where the dev server proxies the API. `make demo` points this at the demo backend on :8001.
const apiTarget = process.env.VITE_API_TARGET ?? 'http://localhost:8000'

export default defineConfig({
  plugins: [themeBoot(), react(), tailwindcss()],
  // appType 'spa' (the default) serves index.html for deep links like /sleep,
  // in both `vite` and `vite preview`; the API prefixes below are proxied first.
  appType: 'spa',
  server: {
    // Accept requests that arrive through `tailscale serve` under this PC's
    // private *.ts.net name (phone testing). Vite still listens on localhost only.
    allowedHosts: ['.ts.net'],
    proxy: {
      '/api': apiTarget,
      '/auth': apiTarget,
      '/sync': apiTarget,
      // The "can't reach" banner probes /health (0.14, D-A1).
      '/health': apiTarget,
    },
  },
})
