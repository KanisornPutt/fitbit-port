// Shared in-page UI check (design-system.md: readability + responsive criteria).
// Paste/evaluate in the page (e.g. a browser tool's JS runner), then call:
//   await window.uiCheck()            -> summary for the current page/viewport/theme
// Reports: horizontal overflow, text under 12px, text contrast failures
// (>=4.5:1, >=3:1 for large text), tap targets under 44px, and chart SVG
// aspect ratios outside 2:1..5:1; and (Release 0.10 motion) the cumulative layout
// shift since the page loaded (flag >= 0.01; reload the page before checking a
// first view) plus any animations still running after `settleMs`. Any CSS colour format (rgb, color(srgb …),
// oklab/oklch mid-transition, …) is converted to sRGB by painting it on a canvas.
window.uiCheck = async ({ settleMs = 400, maxItems = 8 } = {}) => {
  await new Promise((r) => setTimeout(r, settleMs))
  const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })
  const parse = (c) => {
    if (!c) return null
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = '#000'
    ctx.fillStyle = c
    ctx.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
    return [r, g, b, a / 255]
  }
  const lum = ([r, g, b]) => {
    const f = (x) => ((x /= 255) <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4))
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
  }
  const blend = (fg, bg) => {
    const a = fg[3] ?? 1
    return [0, 1, 2].map((i) => fg[i] * a + bg[i] * (1 - a))
  }
  const rootBg = parse(getComputedStyle(document.body).backgroundColor) || [255, 255, 255]
  const bgOf = (el) => {
    const stack = []
    while (el && el !== document.body) {
      const c = parse(getComputedStyle(el).backgroundColor)
      if (c && (c[3] === undefined || c[3] > 0)) {
        stack.push(c)
        if (c[3] === undefined || c[3] >= 0.99) break
      }
      el = el.parentElement
    }
    let base = rootBg
    for (let i = stack.length - 1; i >= 0; i--) base = blend(stack[i], base)
    return base
  }
  const visible = (el) => {
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && +cs.opacity !== 0
  }

  const contrast = []
  const small = []
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  let t
  while ((t = walker.nextNode())) {
    const s = t.textContent.trim()
    if (!s) continue
    const el = t.parentElement
    if (el.closest('script, style, [hidden], [aria-hidden="true"]') || !visible(el)) continue
    const cs = getComputedStyle(el)
    const px = parseFloat(cs.fontSize)
    if (px < 12) small.push({ text: s.slice(0, 30), px })
    if (el.closest('svg')) continue
    const bg = bgOf(el)
    const fg = blend(parse(cs.color), bg)
    const L1 = lum(fg)
    const L2 = lum(bg)
    const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05)
    const large = px >= 24 || (px >= 18.66 && +cs.fontWeight >= 700)
    const need = large ? 3 : 4.5
    if (ratio < need) contrast.push({ text: s.slice(0, 30), ratio: +ratio.toFixed(2), need })
  }

  const targets = [...document.querySelectorAll('a[href], button, [role="button"], input, select, textarea, [role="tab"]')]
    .filter((el) => visible(el) && !el.closest('[hidden]'))
    .map((el) => {
      // A control inside (or tied to) a <label> is tapped through the label, so measure that.
      const lbl = el.closest('label') || (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`))
      const hit = lbl && visible(lbl) ? lbl : el
      const r = hit.getBoundingClientRect()
      const name = el.getAttribute('aria-label') || (lbl && lbl.textContent) || el.textContent || el.tagName
      return { label: name.trim().slice(0, 30), w: Math.round(r.width), h: Math.round(r.height) }
    })
    .filter((x) => x.w < 44 || x.h < 44)

  const charts = [...document.querySelectorAll('svg.recharts-surface, svg[data-chart]')]
    .filter(visible)
    .map((s) => {
      const r = s.getBoundingClientRect()
      return { w: Math.round(r.width), h: Math.round(r.height), ratio: +(r.width / r.height).toFixed(2) }
    })
    .filter((c) => c.w > 120 && (c.ratio < 2 || c.ratio > 5))

  // Motion (0.10): layout shift since load (buffered entries, user-input shifts excluded).
  const layoutShift = await new Promise((resolve) => {
    let sum = 0
    let po
    try {
      po = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) if (!e.hadRecentInput) sum += e.value
      })
      po.observe({ type: 'layout-shift', buffered: true })
    } catch {
      resolve(null)
      return
    }
    setTimeout(() => {
      po.disconnect()
      resolve(+sum.toFixed(4))
    }, 60)
  })
  const animationsRunning = document.getAnimations().filter((a) => a.playState === 'running' && !(a.effect?.getTiming().iterations === Infinity)).length

  const de = document.documentElement
  return {
    page: location.pathname + location.hash,
    viewport: `${innerWidth}x${innerHeight}`,
    theme: de.dataset.theme,
    horizontalOverflow: de.scrollWidth > innerWidth ? `${de.scrollWidth}px > ${innerWidth}px` : false,
    contrastFailures: contrast.length,
    textUnder12px: small.length,
    smallTapTargets: targets.length,
    chartsOutOfRatio: charts.length,
    layoutShift,
    layoutShiftFail: layoutShift !== null && layoutShift >= 0.01,
    animationsRunning,
    samples: {
      contrast: contrast.slice(0, maxItems),
      small: small.slice(0, maxItems),
      targets: targets.slice(0, maxItems),
      charts: charts.slice(0, maxItems),
    },
  }
}
