import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { registerServiceWorker } from './serviceWorker'

const sw = readFileSync(resolve(__dirname, '../../public/sw.js'), 'utf8')
const manifest = JSON.parse(readFileSync(resolve(__dirname, '../../public/manifest.webmanifest'), 'utf8'))

describe('service worker (R14-A07)', () => {
  it('is not registered outside a production build', () => {
    expect(registerServiceWorker({ PROD: false })).toBe(false)
  })

  it('handles page loads only, network first', () => {
    expect(sw).toMatch(/if \(req\.mode !== 'navigate'\) return/)
    expect(sw).toMatch(/fetch\(req\)\.catch/)
  })

  it('never stores anything but the offline page', () => {
    // The only write to the cache is the install-time add of offline.html.
    expect(sw.match(/cache\.(add|addAll|put)\(/g)).toEqual(['cache.add('])
    expect(sw).not.toMatch(/\.put\(/)
    expect(sw).toMatch(/OFFLINE_URL = '\/offline\.html'/)
  })
})

describe('web app manifest (R14-A07)', () => {
  it('opens full screen with the app name and icons', () => {
    expect(manifest.name).toBe('FitBit Port')
    expect(manifest.short_name).toBe('FitBit')
    expect(manifest.display).toBe('standalone')
    const sizes = manifest.icons.map((i: { sizes: string }) => i.sizes)
    expect(sizes).toContain('192x192')
    expect(sizes).toContain('512x512')
    expect(manifest.icons.some((i: { purpose: string }) => i.purpose === 'maskable')).toBe(true)
  })
})
