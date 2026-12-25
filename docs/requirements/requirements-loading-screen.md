# FitBit Port — Requirements: a loading screen, and the built app on your phone

_Status: **APPROVED 2026-12-26** ("go ahead with both"; look picked from mockups: **B, Growing leaves**). Release **0.14.x** on `release-0.14`._

## Background

On the phone the app opens blank for a while, then the page appears. Tailscale serve points at Vite's **dev server**, which sends the app's source unbundled. Measured on this PC on 2026-12-26: 181 files, 16.4 MB uncompressed, in 7 rounds of imports. The built app is one 1.3 MB script (372 KB gzipped) and one 72 KB stylesheet.

## Requirements

- **LS-01. Loading screen.** The two leaves grow from the stem one after the other, fold back and repeat; no text. It is inline in `index.html`, so it needs no script, stylesheet or font. It follows the light/dark choice, is still when the device asks for reduced motion, and goes away when React first renders, with no minimum time.
- **LS-02. Nothing holds it back.** Google Fonts loads without blocking the first paint (text may briefly use the fallback font), and the built stylesheet comes after the loading screen in the page.
- **LS-03. The phone gets the built app.** `make phone` builds into `frontend/dist-phone` and serves it on `127.0.0.1:4174` from a systemd user service, gzipped, with hashed files cached for good. Tailscale serve points there. The dev server on :5173 is unchanged.
- **LS-04.** The page outlines (skeletons) stay: they show while a page waits for its data, after the loading screen.

## Approaches considered

- **Look:** A Pulse (logo and name fading), **B Growing leaves (picked)**, C Page outline (wrong on any page but Today).
- **Serving:** **`vite preview` in a user service (picked):** reuses the proxy settings, no new dependency. The Docker nginx image would need its own route to the backend on this PC. Serving the files from the backend would mix the two and need a backend restart.

## Not included

- iOS launch images (`apple-touch-startup-image`): iOS may still show a short blank moment before the page arrives.
- Splitting the script per page.

## Build log

- **BUILT 2026-12-26** on `release-0.14`. `make check`: 1151 backend and 883 frontend tests pass, plus tsc and the build. `make e2e`: 6/6.
- **Simulated slow link** (20 Mbit/s, 60 ms, Chrome): first open 10.0 s on the dev server, 3.0 s built; opening again 4.7 s and 2.5 s.
- **Checked on the user's iPhone 2026-12-26** over Tailscale: works, and opens before the leaves finish growing.
