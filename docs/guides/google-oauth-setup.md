# Google Cloud / OAuth setup (do this yourself)

These steps need your own Google login, so they're not something I can do
for you. Follow them once, then drop the resulting values into
`backend/.env` (copy from `.env.example`).

## 1. Link your Fitbit Air in the Google Health app
Before any API call will work, your account must be linked on your phone:
1. Install/open the **Google Health** mobile app.
2. Link your Fitbit Air / Google account there and confirm it's syncing.
3. If you skip this, every API call later fails with `ACCOUNT_NOT_LINKED`.

## 2. Create a Google Cloud project
1. Go to https://console.cloud.google.com/projectcreate
2. Name it something like `fitbit-port` and create it.
3. Make sure the new project is selected in the top project picker.

## 3. Enable the Google Health API
1. Go to https://console.cloud.google.com/apis/library
2. Search for **Google Health API** and click **Enable**.
   (If it doesn't appear in the library by name, it may be under a
   restricted/allowlisted API — check Google's current Health Connect /
   Health API docs for the exact enablement path, since this is a newer API
   as of late 2026.)

## 4. Configure the OAuth consent screen
1. Go to https://console.cloud.google.com/apis/credentials/consent
2. User type: **External**.
3. App name: anything (e.g. "FitBit Port — personal").
4. Support email: your email.
5. Scopes: on the **Data Access** tab, add the Google Health API scopes
   this app uses (matching `app/config.py`):
   - `.../auth/googlehealth.activity_and_fitness.readonly`
   - `.../auth/googlehealth.health_metrics_and_measurements.readonly`
   - `.../auth/googlehealth.sleep.readonly`
   - `.../auth/googlehealth.irn.readonly`

   The console also offers `nutrition`, `reproductive_health`,
   `logged_symptoms`, `mindfulness`, `ecg`, and `location` — skip those
   unless you plan to use them (keep to "request only what you use").
   All are "Restricted" scopes.
6. **Publishing status: leave it in "Testing"** — do not submit for
   verification. Verification is a slow process meant for apps with real
   external users; Testing mode is intended for exactly this personal-use
   case.
7. Under **Test users**, add your own Google account email
   (`kanisornputta@gmail.com`). Testing mode allows up to 100 test users.

**Gotcha:** in Testing mode, refresh tokens expire after ~7 days. The
app's Settings page will show a "reconnect" warning once a token is
getting old — just hit the reconnect link and go through consent again.

## 5. Create an OAuth client ID
1. Go to https://console.cloud.google.com/apis/credentials
2. **Create credentials → OAuth client ID**.
3. Application type: **Web application**.
4. Name: anything.
5. Authorized redirect URIs: add exactly
   `http://localhost:8000/auth/callback`
6. Create it, then copy the **Client ID** and **Client secret**.

## 6. Fill in backend/.env
```bash
cp .env.example backend/.env
```
Then edit `backend/.env`:
```
GOOGLE_CLIENT_ID=<client id from step 5>
GOOGLE_CLIENT_SECRET=<client secret from step 5>
GOOGLE_OAUTH_REDIRECT_URI=http://localhost:8000/auth/callback
```

## 7. First call: verify with OAuth Playground (optional but recommended)
Before wiring up the full app, sanity-check that your project/scopes/linking
actually work:
1. Go to https://developers.google.com/oauthplayground
2. Gear icon → check **"Use your own OAuth credentials"** → paste your
   client ID/secret from step 5.
3. In the left panel, manually enter the Health API scope(s) you enabled,
   authorize, exchange for tokens, then make a test API call (e.g.
   `GET https://health.googleapis.com/v4/users/me/identity`) using the
   access token.
4. If you get a real response (not `ACCOUNT_NOT_LINKED` or a 403), you're
   good to run the actual app.

## 8. Run the app and connect
```bash
make dev        # starts the FastAPI backend on :8000
```
Then open `http://localhost:8000/auth/login` in a browser (or use the
Settings page once the frontend is running) to go through the real consent
flow. On success you'll get `{"status": "connected"}`.
