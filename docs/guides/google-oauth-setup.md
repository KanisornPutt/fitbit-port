# Set up your own Google OAuth client

FitBit Port reads your data from the Google Health API. To do that it needs
an **OAuth client**: a client ID and secret from a Google Cloud project. The
repo ships with none (`GOOGLE_CLIENT_ID` is empty in `.env.example`), so you
have two choices:

| | Use someone else's client | Create your own (this guide) |
|---|---|---|
| Setup | Paste the ID and secret you were given into `backend/.env` | About 15 minutes in Google Cloud Console |
| Consent screen | Shows *their* app name and an "unverified app" warning | Shows your own app name |
| Who controls it | The owner can delete it, rotate the secret or drop you as a test user at any time | You do |
| Test-user slot | The owner must add your Google account as a test user | You add yourself |
| Token expiry | Whatever mode the owner chose (Testing = about 7 days) | Your choice (see step 4) |

Either way, your data and tokens stay on your own machine: the app talks to
Google directly and keeps tokens in your OS keyring (or an encrypted file).
The client owner never sees your data. But if you'd rather not depend on
someone else's unverified project, follow the steps below. You need a Google
account and nothing else. Google Cloud doesn't charge for this.

## 1. Link your Fitbit in the Google Health app

Do this before any API call, on your phone:

1. Install or open the **Google Health** mobile app.
2. Link your Fitbit device and Google account there and check that it syncs.

If you skip this, every API call fails with `ACCOUNT_NOT_LINKED`.

## 2. Create a Google Cloud project

1. Go to https://console.cloud.google.com/projectcreate
2. Give it any name (for example `fitbit-port`) and create it.
3. Check that the new project is selected in the project picker at the top.

## 3. Turn on the Google Health API

1. Go to https://console.cloud.google.com/apis/library
2. Search for **Google Health API** and click **Enable**.

   If it doesn't show up by name, check Google's current Health API docs
   (https://developers.google.com/health) for how to enable it. It's a newer
   API and the console path has changed before.

## 4. Configure the OAuth consent screen

1. Go to https://console.cloud.google.com/apis/credentials/consent
2. User type: **External**.
3. App name: anything you like (for example "FitBit Port (personal)").
4. Support email and developer contact: your own email.
5. On the **Data Access** tab, add the four scopes the app uses. They must
   match `google_oauth_scopes` in `backend/app/config.py`:
   - `https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly`
   - `https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly`
   - `https://www.googleapis.com/auth/googlehealth.sleep.readonly`
   - `https://www.googleapis.com/auth/googlehealth.irn.readonly`

   The console also lists `nutrition`, `reproductive_health`,
   `logged_symptoms`, `mindfulness`, `ecg` and `location`. Leave those out:
   the app doesn't use them. All Health scopes are "Restricted".
6. **Publishing status: leave it in "Testing".** Don't submit the app for
   verification. Verification is meant for apps with public users and
   includes a paid security assessment. Testing mode is made for personal use.
7. Under **Test users**, add **your own Google account**: the one linked to
   your Fitbit in step 1. Only listed test users can sign in. Testing mode
   allows up to 100.

**Token expiry:** in Testing mode, Google expires the sign-in about 7 days
after consent. The dashboard warns you before that, and **Settings → Connect**
signs you in again and resyncs. To avoid the weekly reconnect, see
[oauth-testing-mode.md](oauth-testing-mode.md) for the Personal mode and
In production options, and their trade-offs.

## 5. Create the OAuth client ID

1. Go to https://console.cloud.google.com/apis/credentials
2. Click **Create credentials → OAuth client ID**.
3. Application type: **Web application**.
4. Name: anything.
5. Under **Authorized redirect URIs**, add exactly:
   `http://localhost:8000/auth/callback`

   If you run the backend on another host or port, use that address instead
   and set the same value as `GOOGLE_OAUTH_REDIRECT_URI` in step 6. The two
   must match character for character, or Google rejects the sign-in with
   `redirect_uri_mismatch`.
6. Click **Create**, then copy the **Client ID** and **Client secret**.

Treat the client secret like a password: don't commit it or paste it into
issues or chats.

## 6. Fill in backend/.env

```bash
cp .env.example backend/.env
```

Then edit `backend/.env`:

```
GOOGLE_CLIENT_ID=<client ID from step 5>
GOOGLE_CLIENT_SECRET=<client secret from step 5>
GOOGLE_OAUTH_REDIRECT_URI=http://localhost:8000/auth/callback
```

`backend/.env` is git-ignored. On a machine without an OS keyring (for
example headless Linux), also set `TOKEN_ENCRYPTION_KEY`; `.env.example`
shows how to generate one.

## 7. Optional: test with OAuth Playground

To check the project, scopes and Fitbit link before running the app:

1. Go to https://developers.google.com/oauthplayground
2. Click the gear icon, tick **Use your own OAuth credentials** and paste
   the client ID and secret from step 5.
3. In the left panel, type in the Health scopes from step 4, authorize,
   exchange the code for tokens, then call
   `GET https://health.googleapis.com/v4/users/me/identity` with the access
   token.
4. A real response (not `ACCOUNT_NOT_LINKED` or a 403) means you're ready.

Playground uses its own redirect URI. If it complains, add
`https://developers.google.com/oauthplayground` to the client's
**Authorized redirect URIs** too, or skip this step.

## 8. Run the app and connect

```bash
make dev       # FastAPI backend on :8000
make frontend  # React dashboard on :5173
```

Open the dashboard, go to **Settings → Connect** and sign in with the test
user from step 4. Google returns you to Settings and the first sync starts.

**One account per database (0.12.0).** Sign-in checks which Google account it is before
saving anything, and the first sign-in records it. A different account is refused
("That's a different Google account…") and the current data and sign-in stay as they
were. To switch accounts, use **Settings → Wipe data** first (a backup is made), then
connect the new account. **Disconnect** removes the sign-in but keeps the data.

## Troubleshooting

| Error | Likely cause |
|---|---|
| `access_denied` / "app has not completed the Google verification process" | Your account isn't on the **Test users** list (step 4.7) |
| `redirect_uri_mismatch` | The redirect URI in the client (step 5.5) and in `backend/.env` differ |
| `ACCOUNT_NOT_LINKED` | The Fitbit isn't linked in the Google Health app (step 1) |
| 403 on API calls | The Google Health API isn't enabled (step 3), or a scope is missing (step 4.5) |
| Asked to reconnect every week | Expected in Testing mode; see [oauth-testing-mode.md](oauth-testing-mode.md) |
