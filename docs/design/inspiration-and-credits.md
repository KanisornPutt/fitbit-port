# Inspiration & Credits (v0.1)

_Written 2026-11-23._ This project borrows ideas, not code, from the open-source projects below — all solving the same Fitbit-Air-via-Google-Health-API problem independently. Credited here per good open-source practice, consistent with how several of these projects credit each other in their own READMEs.

## [Luraxx/pulse](https://github.com/Luraxx/pulse)

Whoop-style iOS readiness tracker (SwiftUI, Apache-2.0). **Already acted on**: our visual design system (`design-system.md`) — dark near-black UI, teal/mint primary accent, multi-colored recovery/sleep/strain rings, status-dot + badge pattern — is directly inspired by this app's actual screenshots. Also the source of its recovery-score formula as a reference point (HRV 40% / RHR 25% / sleep 25% / respiration 10%, z-scored against a personal baseline, Whoop-style zone bands) worth comparing against when we tune FR-014/FR-019.

## [FlavioAdamo/openfit](https://github.com/FlavioAdamo/openfit)

Electron desktop dashboard (React/shadcn/Tailwind v4), same Google Health API problem, with a Codex-powered chat assistant. **Already acted on**: its stated interface principles — "one primary metric per screen," "no empty cards: unavailable sections remain hidden," "one accent color for status, progress, and actions" — reinforced the design direction we picked, and the JetBrains Mono idea for numeric values. **Also acted on (2026-11-23)**: its actual screenshot's layout — a left sidebar with grouped, icon-coded nav replacing a top-tab bar, and a card-grid content structure (compact stat row → larger detail cards with chart+ring → a secondary-readings grid → a trends row) — adopted into `design-system.md`'s "Layout patterns" section, on top of (not replacing) the Pulse-sourced color palette.

## [adityaongit/pulse](https://github.com/adityaongit/pulse)

A more full-featured self-hosted web version in the same "Pulse" family (Next.js/Drizzle/Postgres, Docker, PolyForm Noncommercial license) — itself credits WHOOP for design inspiration and a project called "noop" for its scoring engine. Notable, not yet acted on:
- **"Strain Target" and "Energy Bank"** — a daily target strain goal and a battery-style daily energy budget metric. Candidate ideas for Phase 5+ beyond what's currently speced (FR-012–FR-019), not committed to anything yet.
- **Self-hosting behind Tailscale for remote/phone access** — a real precedent for the "tunnel" option we discussed earlier for logging from your phone when the laptop's reachable but you're not near it.
- **"Optional AI coach with your own key"** — independent validation that the embedded-chat idea (our FR-033/FR-034) is a feature other projects in this space consider worth having.

## [arpanghosh8453/fitbit-grafana](https://github.com/arpanghosh8453/fitbit-grafana)

A Python script + InfluxDB + Grafana stack (legacy Fitbit API, now with Google Health migration support). Different architecture (we don't use InfluxDB/Grafana), but one transferable idea: its bulk-backfill strategy **fetches the least rate-limit-constrained data types first and the most constrained (high-resolution intraday) last**, going dormant and auto-resuming when it hits a rate ceiling. Not urgently needed — our Google Health API backfill hasn't hit a hard rate wall the way legacy Fitbit's 150-calls/hour limit did — but worth keeping as a fallback strategy for `app/sync/worker.py` if that ever becomes a problem.

## [harsh7z/fitbit-air-coach](https://github.com/harsh7z/fitbit-air-coach)

An AI coach reachable over **iMessage** (via a service called Linq), using Claude with a tool-use loop against live Google Health data — no app, no dashboard, just a text thread. The most directly useful find of the five. See recommendations below.

---

## Recommendations worth a decision

**1. A texting-reachable coach would solve the "I don't always have the laptop" problem better than what we discussed.** Our existing answer (Tailscale tunnel, or capture-now-batch-log-later) still requires either the laptop being reachable or a delay. A text-message interface is reachable from literally any phone, instantly, no app or VPN. The tradeoff: it needs a separate always-on service (even lightweight) and its own paid Anthropic API key (same billing conversation we already had for the embedded chat) — this project's architecture is explicitly local-only (NFR-018), so this would be a real, conscious scope expansion, not a small addition. **Not recommending to build now** — just flagging it as a strong option for a future phase if the local-only constraint ever gets revisited.

**2. Two things worth adopting into our own coach design now, cheaply:**
   - **"Never invent a missing figure — say so instead."** A concrete, explicit grounding rule worth adding to FR-033's medical-advice/coaching-tone guardrail, for both the MCP prompts and the embedded chat.
   - **A leaner tool surface.** `fitbit-air-coach` gets by with just two tools (`get_day`, `get_metric_trend`) instead of our planned twelve `coach_tools` functions, by making each tool more general/composable rather than one tool per concept. Worth reconsidering FR-029's tool list shape when Phase 6 actually starts — not an urgent change now, since only `log_journal` exists so far.

**3. A real caveat for our own architecture, surfaced by this project's config docs:** it explicitly notes that authenticating via a Claude subscription token for API-style usage is rate-limited, separately from a paid API key. That's relevant to our Phase 6 plan to drive the embedded chat via a spawned headless Claude Code process on the Pro/Max subscription (architecture-overview.md) — worth validating early in Phase 6 that this holds up under real chat volume, rather than assuming it's unlimited.
