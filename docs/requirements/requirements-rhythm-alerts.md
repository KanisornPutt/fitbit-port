# FitBit Port — Requirements: show irregular-rhythm (AFib) alerts

_Status: **go-ahead from you 2026-12-29** ("just do the showing irregular-rhythm alerts"). The decisions below were made while building; change any of them. Release **0.14.x** on `release-0.14`. · Backlog item 27._

## Background

A Fitbit can look for signs of atrial fibrillation (AFib) and send an irregular-rhythm notification. The app asks Google for these on every sync, but no page, API or coach tool shows them. Checking the code turned up three more things:

1. **Alerts were filed under the day they were fetched**, not the day they happened. Google's list has no date filter, so every sync gets every alert again, and one old alert would have been stored as new each day.
2. **Google publishes the format now** (`IrregularRhythmNotification`: the observed interval and its analysis windows). When the sync was written it wasn't documented.
3. **Google also says whether alerts are on** (`users/me/irnProfile`: set up, enrolled, last data checked), with the permission the app already has. Without it, "no alerts" and "alerts are off" look the same.

## Goal

If Google flags an irregular rhythm, you can't miss it in the app, and it tells you what to do without diagnosing.

## Decisions

- **D-R1. Today: a banner at the top of the page,** above the story, in the early-warning style. It stays **until you press "Got it"**, however old the alert is, and that counts on all your devices. A timer could hide an alert you never saw.
- **D-R2. Vitals: an "Irregular rhythm alerts" card** at the top while an alert is unread and at the bottom after that, with every alert (newest first), or one line saying there are none, or that alerts are off. Hidden when the app knows neither (for example demo mode).
- **D-R3. Wording (NFR-019).** Google's finding, passed on as it is: "Google's check found signs of an irregular rhythm that can be AFib. It isn't a diagnosis. Show it to a doctor, even if you feel fine." Plus: chest pain, fainting or trouble breathing means emergency care now.
- **D-R3b. No all-clear beside an alert.** While an alert is unread, Today's headline doesn't add that your heart is within its usual range (that means resting heart rate and HRV). Its "steady heart rhythm" was really about HRV, so it now says "steady HRV".
- **D-R4. Coach.** `get_day` carries the alerts, and the morning note opens with an alert until you press "Got it". It says see a doctor, never a diagnosis.
- **D-R5. No phone notification.** That is item 29 (reminders). Google's own app sends one.

## Requirements

- **RR-01 Storage.** A `rhythm_alerts` table, one row per alert, keyed by its start in UTC. Re-fetching never duplicates an alert and never undoes "Got it". Cleared by a wipe; included in backups.
- **RR-02 Reading.** Parse Google's documented format. One unreadable alert is logged (no content) and doesn't block the others.
- **RR-03 On or off.** Read `irnProfile` at most once a day. A failure never breaks the sync.
- **RR-04 API.** `/api/summary` has the alerts not marked as read; `/api/vitals` has all of them and the on/off state. `POST /api/rhythm-alerts/seen` marks the given ones.
- **RR-05 Today banner** (D-R1, D-R3). Lands with the page, no layout shift.
- **RR-06 Vitals card** (D-R2).
- **RR-07 Coach** (D-R4), with the playbook and MCP guide updated.
- **RR-08 Tests** for each of the above; browser check at 375, 1512 and 1920, light and dark, on made-up data.

## Out of scope

- Phone notifications, ECG readings, and any rhythm analysis of our own.

## Build log

**Built 2026-12-29 on `release-0.14`** (not deployed):

- RR-01 to RR-08 done: `app/rhythm.py`, `app/api/rhythm.py`, the `rhythm_alerts` table, `frontend/src/components/RhythmAlerts.tsx`; tests in `test_rhythm_alerts.py` and `RhythmAlerts.test.tsx`, plus the headline and card-order tests.
- **Never tried on a real alert.** The account has none, so parsing follows Google's published format and the tests use made-up data. The real on/off answer from Google can be checked after the next deploy.
- Browser, on demo data with made-up alerts: Today at 375 and 1512 light and 1920 dark, Vitals at 1512 light and 375 dark. No overflow, contrast failures or layout shift. "Got it" clears Today and keeps the alert on Vitals.
- Found in the browser: the headline "your heart is within its usual range" right under an alert (D-R3b).
