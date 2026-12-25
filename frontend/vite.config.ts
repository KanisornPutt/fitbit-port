import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { bootSplashMarkup, bootSplashStyle, stylesheetAfterSplash } from './src/lib/bootSplash.ts'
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

/* The loading screen, inline in index.html (LS-01, LS-02). */
function bootSplash(): Plugin {
  return {
    name: 'fp-boot-splash',
    transformIndexHtml: {
      order: 'post',
      handler: (html) =>
        stylesheetAfterSplash(html.replace('<!-- boot-splash -->', `<style>${bootSplashStyle()}</style>${bootSplashMarkup()}`)),
    },
  }
}

/* `vite preview` (make phone, LS-03) sends files uncompressed and rechecks them on every open.
   Like nginx.conf, gzip the hashed build files and let the phone keep them for good. */
function previewAssets(): Plugin {
  const zipped = new Map<string, Buffer>()
  return {
    name: 'fp-preview-assets',
    configurePreviewServer(server) {
      const dir = resolve(server.config.root, server.config.build.outDir, 'assets')
      server.middlewares.use((req, res, next) => {
        const m = /^\/assets\/([\w.-]+\.(js|css))$/.exec((req.url ?? '').split('?')[0])
        if (!m || (req.method !== 'GET' && req.method !== 'HEAD')) return next()
        const file = join(dir, m[1])
        if (!existsSync(file)) {
          res.statusCode = 404
          return res.end()
        }
        res.setHeader('Content-Type', m[2] === 'js' ? 'text/javascript' : 'text/css')
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
        res.setHeader('Vary', 'Accept-Encoding')
        let body = zipped.get(file)
        if (/\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) {
          if (!body) zipped.set(file, (body = gzipSync(readFileSync(file))))
          res.setHeader('Content-Encoding', 'gzip')
        } else body = readFileSync(file)
        res.setHeader('Content-Length', body.length)
        res.end(req.method === 'HEAD' ? undefined : body)
      })
    },
  }
}

// Where the dev server proxies the API. `make demo` points this at the demo backend on :8001.
const apiTarget = process.env.VITE_API_TARGET ?? 'http://localhost:8000'

export default defineConfig({
  plugins: [themeBoot(), bootSplash(), previewAssets(), react(), tailwindcss()],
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
