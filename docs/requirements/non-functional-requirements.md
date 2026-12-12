# FitBit Port — Non-Functional Requirements (v0.1)

_Last updated: 2026-11-22_ · Source: [raw/requirements.md](../archive/raw/requirements.md), [raw/architecture-overview.md](../archive/raw/architecture-overview.md)

Scope note: this is a **local-only, single-user, laptop-hosted** application. NFRs are written for that context, not for a multi-tenant cloud service — see NFR-018 for what changes if it moves to the cloud later.

## 1. Security

**NFR-001 — Read-only scopes.** The system shall request only `.readonly` OAuth scopes. *(supports FR-035)*

**NFR-002 — Encrypted token at rest.** OAuth tokens shall never be stored in plaintext; OS keyring is preferred, with Fernet-encrypted SQLite as the only fallback. *(implements FR-003)*
- Measurement: inspecting the SQLite file or keyring entry directly must not reveal a usable token without the encryption key.

**NFR-003 — Secrets out of version control.** Client ID/secret live in `.env` (git-ignored); the encryption key and tokens are never committed.

**NFR-004 — Data minimization in MCP exposure.** The MCP server shall expose derived summaries, not raw minute-level readings, by default. *(implements FR-037)*

## 2. Reliability

**NFR-005 — Idempotent sync under retry.** Re-running sync for an already-synced window shall not duplicate or corrupt data, including after a crash mid-sync. *(implements FR-007)*
- Measurement: kill the sync process mid-run and re-trigger it; row counts match a clean single run.

**NFR-006 — Rate-limit resilience.** A `429` from the Google Health API shall not fail the sync outright; the client backs off and retries per FR-005, up to a bounded number of attempts before surfacing a sync error rather than retrying forever.

**NFR-007 — Expiry-aware auth.** The system shall detect an expired or soon-to-expire token (FR-004) and degrade to a clear "reconnect needed" state rather than failing sync silently or crash-looping.

**NFR-008 — Polling, not webhooks.** Because the laptop has no public HTTPS endpoint, data freshness depends entirely on the scheduled + on-demand poll interval (FR-008), not push delivery — acceptable staleness is therefore bounded by the configured sync interval (default 30 min), not real-time.

**NFR-009 — Sync fault isolation.** Per FR-009, one data type failing (unsupported for the account/device, or an unrecoverable API error) shall not abort the sync run for other data types; the failure shall be logged per-data-type, not raised as a top-level sync failure.

## 3. Performance

> Note: the targets below are intentionally qualitative, not numeric SLAs — appropriate for a single-user personal tool. If this becomes a pain point in practice, revisit with concrete thresholds (e.g. "Today page interactive in <1s on the reference laptop").

**NFR-010 — Dashboard responsiveness on local hardware.** Dashboard pages (Today/Sleep/Vitals/Activity/Insights) shall render from already-synced local SQLite data, not live API calls, so page load is bounded by local query + render time, not external network latency.

**NFR-011 — Metrics computation cost.** Rolling baselines, anomaly flags, and recovery score (FR-012–FR-014) shall be computed from local SQLite/pandas operations sized for a single user's history (not a multi-tenant dataset), so no distributed computation is required.

**NFR-012 — Chat latency acknowledgment.** Because the in-dashboard chat (FR-033) is driven by a spawned headless Claude Code process rather than a lightweight API call, each chat turn carries process-spawn overhead in addition to model latency — this is an accepted tradeoff for avoiding separate Anthropic API billing (see architecture-overview.md "In-dashboard coach chat"), not a defect. See also NFR-022 — this approach's actual rate-limit behavior under real usage is unvalidated.

## 4. Usability

**NFR-013 — Reconnect clarity.** The expiry warning and reconnect flow (FR-004) shall require no more than one click from the warning to the start of the Google OAuth flow.

**NFR-014 — Honest error states.** An `ACCOUNT_NOT_LINKED` or token-expired condition shall surface a specific, user-actionable message (FR-002, FR-004), never a raw HTTP error or stack trace, in both the dashboard UI and MCP tool responses.

**NFR-015 — Explicit, visible chat context.** When widget data is attached to the embedded chat (FR-028), the user shall see what was attached before sending — context must never be pinned or sent invisibly.

## 5. Maintainability

**NFR-016 — Config-driven tuning.** All anomaly thresholds, baseline windows, and recovery-score weights (FR-012–FR-014) shall live in `metrics/config.yaml`, changeable without a code deployment, consistent with the project's planned monthly re-tuning cadence. *(implements FR-020)*

**NFR-017 — Automated test coverage.** The backend shall be tested with pytest against recorded Google Health API fixtures (not live calls), and the frontend shall be tested with Vitest, per architecture-overview.md's stack choices — so sync/metrics logic can be verified without depending on live API availability or quota.

**NFR-018 — Cloud-migration path kept open.** Local-only choices (SQLite, polling, stdio MCP) are deliberate for v0.1, not accidental lock-in: the design anticipates swapping SQLite → Postgres, polling → webhooks, and stdio MCP → remote (Streamable HTTP) MCP if the project moves off a single laptop later. This NFR exists so future implementation choices (e.g. raw SQL coupled tightly to SQLite-only syntax) are flagged as technical debt against this migration path, not treated as free.

## 6. Compliance & privacy

**NFR-019 — Not a medical device.** The system is a wellness-trend tool, not a diagnostic device; the only FDA-cleared feature in the underlying data (AFib notifications) is passed through as-is, never reinterpreted as a diagnosis. *(implements FR-036)*

**NFR-020 — Local data residency.** Synced health data shall remain on the local machine by default; no third-party analytics or telemetry service receives raw health data in v0.1.

**NFR-021 — Scope-minimized consent screen.** The Google OAuth consent screen shall request only the scopes enumerated in FR-001/NFR-001, kept in Testing mode with the user's own account added as a test user, consistent with personal (non-commercial) use of restricted health scopes.

**NFR-023 — Nothing personal in the logs.** Log lines may carry data types, dates, counts, error codes, IDs, file paths and exception text. They shall never carry health values, journal or chat text, coach answers, or tokens and other secrets, so a log file can be shared for a bug report. `backend/tests/test_log_privacy.py` scans every logger call to keep it so. *(requirements-logging RL-03)*

## 7. Risks flagged, not yet validated

**NFR-022 — Subscription-driven chat rate limits (unvalidated).** The planned approach for FR-033 (spawning a headless Claude Code process to drive the in-dashboard chat on the Pro/Max subscription rather than a paid API key) has not been tested under real chat volume. [harsh7z/fitbit-air-coach](https://github.com/harsh7z/fitbit-air-coach) (see docs/design/inspiration-and-credits.md) notes in its own config docs that authenticating this way is rate-limited, separately from an API key. Before Phase 6 is considered complete, this shall be validated with realistic usage (not just a smoke test); if the rate limit makes the chat unusable, the fallback is the paid-API approach originally considered and rejected for cost, or reducing chat frequency expectations. *(flags a risk against FR-033; does not change NFR-012's accepted latency tradeoff, which is a separate concern.)*
