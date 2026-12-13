# Import a Google Health Takeout export

**Settings → History → Import from Google Takeout** (0.12.0) reads the export Google Takeout makes of your Google Health data and fills gaps in the app's database. It never changes what the app already fetched from Google's API.

When is it useful?
- Your account has Fitbit history older than the API's reach.
- You're rebuilding after a wipe and have no backup.

If the export holds nothing new, the preview says so and offers no Import button.

## Getting the export

1. Go to [Google Takeout](https://takeout.google.com/), choose **Deselect all**, then select only **Google Health** (Fitbit data moved there).
2. Export as `.zip`. Large exports come in parts (`…-1-001.zip`, `…-2-002.zip`).
3. Leave the download where it is. The app reads it in place: it never unpacks, copies or moves it. Keep it private: it holds location data too.

## Importing

1. **Choose export…** (the `.zip`, or several parts at once) or **Choose a folder instead** (an extracted export).
2. The app checks **whose export it is** before anything is written. In order:
   1. the export's Fitbit ID against the connected account's;
   2. if that can't be compared, the sleep and workout IDs both hold (Google uses the same IDs in the export and the API);
   3. otherwise the daily step totals;
   4. if there's nothing to compare (an empty database), it asks once whether the export is from the account connected now.

   A different account is refused, with a pointer to **Wipe data**.
3. The **preview** shows, per type, the export's date range and how many days, sleeps and workouts are new.
4. **Import** makes a kept-forever `fitbit-before-import-…` backup first (if that fails, nothing is imported), then runs in the background with a progress bar and **Stop**. Running it again after a stop simply carries on, because every write only adds what's missing. Sync and History fetch pause while it runs.

## What's imported, and how

| Export | In the app |
|---|---|
| Steps, Distance | minute rows and daily totals, from the watch only (phone sources would count steps twice) |
| Active Energy Burned | minute rows and daily total, from every source (that's how Google's own daily figure adds up) |
| Calories | daily total: the Google Health app's figure when it has the day, otherwise other non-phone sources |
| Active Zone Minutes, Time In Heart Rate Zone | zone minutes |
| Heart Rate | one value per minute (the average of that minute's readings) |
| Heart Rate Variability | overnight HRV readings |
| Daily HRV, resting heart rate, blood oxygen, breathing rate, sleep temperature | daily vitals |
| UserSleeps + UserSleepStages | sleeps with stages. Only the newest version of each night is kept (the export keeps old versions), and the longest sleep per night is the main sleep. |
| UserExercises | workouts. One that overlaps a stored workout is skipped, because the API can list the same session under another ID. |

Rules:
- **What's already stored wins.** A day that already has a daily total keeps it. A stored sleep or workout keeps its place.
- **Times:** the export is in UTC, and days are counted in the app's time zone.
- **Freed minute detail stays freed.** For days before the minute-detail cutoff, only daily totals are kept.

## What's never read

- Location files (`Coarse Physical Location`, `Semantic Location Context`), weather, social, surveys and device events are never opened.
- From your profile, only the Fitbit ID is read: it's compared, never stored.
- Not imported, because the app doesn't store them or computes its own: Google's sleep scores and readiness, body-temperature samples, floors, swims, pace, moods, weight and height.
- Log lines carry counts and file types, never values or IDs.

Turned off in demo mode.
