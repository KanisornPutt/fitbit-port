# FitBit Port: frontend

The React dashboard for FitBit Port. See the [main README](../README.md) for what it shows and how to set it up.

**Stack:** React, Vite, TypeScript, Tailwind v4, TanStack Query, Recharts and react-router. Tests use Vitest and Testing Library; lint is Oxlint.

## Commands

```bash
pnpm dev     # dev server on :5173, proxies /api, /auth and /sync to VITE_API_TARGET (default :8000)
pnpm test    # vitest run
pnpm lint    # oxlint
pnpm build   # type-check (tsc -b) and production build
```

From the repository root, `make frontend` runs the dev server and `make demo` runs the whole app on synthetic data (frontend on :5174, API on :8001).

## Layout

```
src/pages/          one file per page: Today, Sleep, Vitals, Activity, Insights, Journal, Goals, Coach, Settings
src/components/     shared pieces (InfoTip, charts, cards) and per-page folders (today/, goals/, vitals/, insights/, ...)
src/lib/            API client and types (api.ts), formatting, theme and panel preferences
scripts/ui-check.js in-browser UI check: contrast, text size, tap targets, overflow, chart proportions
```

## UI rules

- The design system is in [docs/design/design-system.md](../docs/design/design-system.md).
- Check layout at 375, 1512 and 1920 px, in light and dark. With the dev server running, load `scripts/ui-check.js` in the page and call `await window.uiCheck()`.
- Screenshots for docs come from `make demo` only, never from real data.
