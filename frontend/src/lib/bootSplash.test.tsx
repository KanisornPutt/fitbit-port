/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { act } from '@testing-library/react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'
import { bootSplashMarkup, bootSplashStyle, stylesheetAfterSplash } from './bootSplash'

describe('loading screen', () => {
  it('draws the same leaves as the logo', () => {
    const logo = readFileSync('src/components/Logo.tsx', 'utf8')
    const paths = [...bootSplashMarkup().matchAll(/ d="([^"]+)"/g)].map((m) => m[1])
    expect(paths).toHaveLength(2)
    for (const d of paths) expect(logo).toContain(d)
  })

  it('stands still for reduced motion', () => {
    expect(bootSplashStyle()).toContain('prefers-reduced-motion:reduce')
  })

  it('is replaced by the first React render', async () => {
    const el = document.createElement('div')
    el.innerHTML = bootSplashMarkup()
    const root = createRoot(el)
    expect(el.querySelector('#boot-splash')).not.toBeNull()
    await act(async () => root.render(<p>app</p>))
    expect(el.innerHTML).toBe('<p>app</p>')
    await act(async () => root.unmount())
  })

  it('has its placeholders in index.html, and web fonts do not block it', () => {
    const html = readFileSync('index.html', 'utf8')
    expect(html).toContain('<div id="root"><!-- boot-splash --></div>')
    expect(html).toContain('<!-- theme-boot -->')
    expect(html).toMatch(/rel="stylesheet"\s+media="print"\s+onload="this.media='all'"/)
  })

  it('moves only the built stylesheet below the loading screen', () => {
    const css = '<link rel="stylesheet" crossorigin href="/assets/index-a1.css">'
    const font = '<link rel="stylesheet" href="https://fonts.example/x">'
    const out = stylesheetAfterSplash(`<head>\n${font}\n${css}\n</head><body><div id="root"></div>\n</body>`)
    expect(out.indexOf(css)).toBeGreaterThan(out.indexOf('id="root"'))
    expect(out.split(css)).toHaveLength(2)
    expect(out.indexOf(font)).toBeLessThan(out.indexOf('</head>'))
  })
})
