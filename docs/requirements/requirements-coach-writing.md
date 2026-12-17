# FitBit Port — Requirements: a clear "coach is writing" state

_Status: **APPROVED 2026-12-17** as recommended (your answer: "As recommended"); **BUILT 2026-12-17 on `release-0.13`** (not released; build log at the end). Design picked: **B + C** (typing dots on the Coach label + a breathing skeleton where the text will land). Release **0.13.x** (0.13 is still open). · Backlog item 25._

## Background

While the coach writes a page note or a weekly review, the app shows a single still line of grey text ("The coach is writing a note…"). It's easy to miss, and a weekly review takes a minute or two with nothing to show it's still working. Chat already has typing dots and streams its reply, so it stays as it is.

**What the app does today** (checked 2026-12-17):

1. **Page note** (`PageCoachNote`): "The coach is writing a note…" with no note yet, or "Writing a new note…" under the old note dimmed to 60%. The note is written on the server in its own task (`asyncio.shield`), so **leaving the page doesn't stop it**, and a second request joins the run in progress. But `GET /api/page-notes/{page}` doesn't say a note is being written, so coming back mid-write shows the old note with no sign of work.
2. **Weekly review, Insights** (`CoachViewCard`): "Writing your first weekly review…" or "Running… the coach is writing a review of the last 7 days. This takes a minute or two." Runs in the background; `GET /api/coach/weekly` has `running`, but no start time and no record of how long earlier runs took.
3. **Weekly review, Settings** (`WeeklyReviewSettings`): "Writing a review now…", button "Writing…".
4. **Chat** (`ChatMessages`): typing dots + "Thinking…", then the reply streams in. Out of scope; its dots are reused.
5. Notes and reviews **don't stream**: the text arrives whole at the end. Showing the text as it's written would need streaming on the server, so it's out (backlog item 25).

Mockup: `design/mockups/coach-writing/` (git-ignored, real text). Your pick: **B + C**.

## Decisions

_Answered by you on 2026-12-17 unless marked open._

- **D-W1. Style: B + C.** The chat's typing dots sit next to the "Coach" label while it works; grey skeleton lines the size of a note breathe in the body where the text will go, with the status line under them. When the text arrives it fades in over the same space.
- **D-W2. A waiting state may loop.** New exception to the 0.10 rule that motion runs once: a waiting state loops for as long as the coach works, using only opacity (dots, skeleton). Under reduced motion nothing moves: the dots and skeleton show still and the status text says the same thing.
- **D-W3. Re-writing an existing note:** the old note stays readable, dimmed, and breathes gently (opacity between about 45% and 70%); dots on the label and "Writing a new note…" under it. No skeleton, so the card doesn't change size.
- **D-W4. Long waits (weekly review) show more:** time so far, the usual length, a thin progress bar, and that you can leave the page.
  - **The usual length** (approved as recommended): keep the last 5 run durations on the server and show the middle one, rounded ("usually about 1 min"). With no past runs, show "usually 1–2 min". After twice the usual time, add "taking longer than usual, still working".
  - **The progress bar: kept** (approved as recommended). The server can't tell how far along a review is, so the bar only follows elapsed time against the usual length and stops at 95% until the review arrives.
- **D-W5. Page notes: show the state after coming back** (approved as recommended): `GET /api/page-notes/{page}` reports `writing: true` while a note for that page is being written, and the page polls every few seconds while it's true, so leaving and coming back still shows the writing state and then the new note.
- **D-W6. Page notes show no timer.** They take seconds, so only dots + skeleton/status line. (The time line is for weekly reviews only.)

## Requirements

- **RW-01 Shared pieces.** One `CoachWriting` component (dots on the label + skeleton + status line) and the CSS in `index.css` next to `fp-dots`: `fp-breathe` keyframes for skeleton lines and the dimmed old note. Dots reuse `fp-dot`. Only opacity animates. Tokens in `lib/motion.ts`.
- **RW-02 No layout shift.** The skeleton is about the height of a typical note (4 lines, the last shorter) so the card grows little when the note arrives; the old note in a re-write keeps its space. Arrival uses the existing fade (`FADE_MS`/`ENTER_MS`), every time a note arrives, not only on first view.
- **RW-03 Reduced motion.** With the OS setting (or `fp-reduced-motion=1`) everything is still: dots at their resting opacity, skeleton solid, old note at 60%, the time line still counts (text, not motion), the bar jumps without easing.
- **RW-04 Page note** (`PageCoachNote`, every page that has one): D-W1 for the first note, D-W3 for a re-write, D-W5 after coming back. `role="status"` on the status line only; dots and skeleton `aria-hidden`.
- **RW-05 Weekly review, Insights** (`CoachViewCard`): D-W1 + D-W4 for the first review and for "Run now" (the latest review stays readable and dimmed during a re-run, as D-W3). The time line reads "0:42 so far · usually about 1 min · you can leave this page, it keeps going".
- **RW-06 Weekly review, Settings** (`WeeklyReviewSettings`): dots before "Writing a review now…" plus the time so far ("· 0:42"); button stays "Writing…", disabled.
- **RW-07 Server.** `GET /api/coach/weekly` adds `running_since` (ISO time, null when idle) and `usual_seconds` (middle of the last 5 durations, null if none); each finished run stores its duration. `GET /api/page-notes/{page}` adds `writing` (D-W5). No schema change: settings keys only.
- **RW-08 Tests.** Frontend: each place shows dots + skeleton/status while busy, the re-write keeps the old note, reduced motion leaves no animation, the time line and "longer than usual". Backend: `running_since`/`usual_seconds` and `writing` set and cleared, including when a run fails.
- **RW-09 Check.** `ui-check` at 375, 1512 and 1920, light and dark, reduced motion on and off; a real note and a real "Run now" on the service once you OK it (a real coach call).

## Not in scope

Streaming notes or reviews as they're written; changing chat; a real progress figure from the coach; motion settings in the app.

## Build log (2026-12-17)

- Built by two Sonnet workers (server, frontend) from this doc; reviewed in the main session.
- Server: `weekly.py` keeps the run's start time and the last 5 successful durations (settings key `weekly_run_seconds`); `page_notes.get_note` adds `writing`.
- Frontend: `components/coach/CoachWriting.tsx` (TypingDots, also used by chat now; WritingSkeleton; time helpers), `fp-breathe` / `fp-breathe-old` / `fp-fade-note` in `index.css`, `BREATHE_MS` in `lib/motion.ts`. On review: the ticking time in Settings is `aria-hidden`, since it sits in a live region.
- `make check`: 1022 backend, 788 frontend tests pass.
- Browser check on the demo through a mock proxy that answers "writing" (the demo has the coach off): first note, re-write, note arrival, weekly review (first, usual known, taking longer), Settings, at 1512 and 375, light and dark, reduced motion (nothing animates, old note at 60%). ui-check: no contrast, size, tap-target or overflow failures.
- Seen, not from this change: the page's coach note card appears a moment after the page, which can push the cards below it down (layout shift). It happens with or without the writing state.
- Real check on the service (2026-12-17, your OK; service restarted onto release-0.13 after a backup): a new Vitals note showed dots + the dimmed old note, then landed (about 20 s). A real "Run now" on Insights showed dots, the dimmed previous review, the time line and bar; after a reload mid-run the time carried on from the server's start; the review landed after about 50 s and `usual_seconds` is now set. Leaving and coming back mid-note wasn't caught live (the note finished first); covered by the mock check and tests.
