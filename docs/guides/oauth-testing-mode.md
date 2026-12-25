# OAuth Testing mode and the 7-day token expiry (R2-18)

_Researched 2026-11-30. All "accessed" dates are 2026-11-30. Items marked **[UNCONFIRMED]** could not be verified from an official source._

> **Decision 2026-11-30:** the user is staying in Testing mode for now and reconnecting about weekly. Revisit Personal mode if weekly reconnects become a nuisance.

## Tested 2026-12-23

### Q4: a `.ts.net` redirect URI works

Google accepts `https://<machine>.<tailnet>.ts.net/auth/callback` as an authorized redirect URI on a Web client. Tested once on this PC's tailnet address (2026-12-23):

- The address was added to the existing client's redirect URIs, next to the localhost one. The client stays in Testing mode.
- A throwaway backend took the callback. It had its own database, and the OS keyring was off (`PYTHON_KEYRING_BACKEND=keyring.backends.fail.Keyring`), so the real token wasn't touched. Tailscale serve sent `/auth` to it for the test only.
- Google redirected back over the tailnet, and the sign-in finished with all four Health scopes (`connected=1`). Afterwards, the real token's fingerprint was unchanged and the serve config was restored exactly.
- The address only has to resolve in the browser that signs in, which is a tailnet device. Google never connects to it.

**Result:** a server can sign in directly at `https://<vm>.<tailnet>.ts.net`, with `PUBLIC_URL` set and its `/auth/callback` added to the client. The `tailscale ssh -L` tunnel stays as the fallback.

## TL;DR recommendation

For a single-user personal app, the best option is **Personal mode** (see Q2). It's Google's own "personal use" route: no verification, no unverified-app warning, and, if the doc's wording holds, no Testing-mode expiry. It is **irreversible** (the project can't later be shared or converted), and the Console behaviour for the Health scopes is **[UNCONFIRMED]**. Check it on a throwaway project first. Don't flip the real project blind.

Fallback: set **In production** without verification. Google's docs support this for personal or under-100-user use, with the "unverified app" warning that you click through. Whether tokens then last until revoked is **only supported by forum reports, not Google docs**.

If neither works, stay in Testing and re-authenticate roughly weekly. The app already warns in the sidebar and Settings, and auto-syncs after a reconnect, so that is a low-cost fallback.

## Findings

### 1. Why Testing-mode refresh tokens expire, and when

- Google's rule: an external consent screen in "Testing" gets refresh tokens that expire after **7 days**. The user's authorization expires seven days after consent.
- It applies to **all scopes except** the basic profile scopes (`openid`, `userinfo.email`, `userinfo.profile`). Our four `googlehealth.*` scopes are not exempt.
- Other expiry causes, which also apply in production: user revocation, 6 months of non-use, a password change (Gmail scopes only), more than 100 live refresh tokens per account per client ID, time-limited grants, and admin policy.
- Sources:
  - [OAuth 2.0 expiration rules](https://developers.google.com/identity/protocols/oauth2#expiration) (accessed 2026-11-30)
  - [Publishing status help](https://support.google.com/cloud/answer/15549945) (accessed 2026-11-30)

### 2. What "In production" requires for these scopes

- **Classification:** the [Health scopes list](https://developers.google.com/health/scopes) doesn't label sensitivity. The [App verification page](https://developers.google.com/health/app-verification) says "Most scopes for the Google Health API are restricted". The [migration-guide search summary](https://developers.google.com/health/migration) said all are restricted, but the page text I fetched didn't contain that. Treat all four as **restricted [per-scope label UNCONFIRMED]**. The Cloud Console labels each scope when you add it, so check there.
- **Verification and security assessment:** required before an app is *publicly available*. That means OAuth verification plus an annual third-party CASA security assessment (about $500–$4,500, 2–6 weeks). Source: [App verification](https://developers.google.com/health/app-verification) (accessed 2026-11-30).
- **User cap:** unverified apps are limited to **100 users**. Google's cap is "100 new users in total", for the project's lifetime, and it can't be reset. Sources: [App verification](https://developers.google.com/health/app-verification) and [Unverified apps](https://support.google.com/cloud/answer/7454865) (accessed 2026-11-30).
- **Personal use is explicitly allowed without verification.** Source: [When verification is not needed](https://support.google.com/cloud/answer/13464323) (accessed 2026-11-30).
  - Under 100 users: no verification, but users see the unverified-app warning.
  - **Personal mode**: "If you are the only user of your app, you can create your project and OAuth client in Personal mode." It is limited to the creator's account, shows no unverified warning, and once set it can't be shared or converted.
- **Does an unverified production app for one developer still work?** Per the above, yes in principle. The [Unverified apps page](https://support.google.com/cloud/answer/7454865) doesn't say explicitly that a developer can keep using one. **[Partly UNCONFIRMED]**
- **Whether the Health API honours the personal-use exemption** for restricted scopes is not stated on the Health docs. **[UNCONFIRMED]**

### 3. Token lifetime after switching to production without verification

- Google's docs tie the 7-day expiry to **Testing status only**. The expiration page lists no 7-day rule for production.
- No official page explicitly says "unverified production tokens last until revoked". Forum posts report both outcomes: some say the switch fixed it, and one says tokens still expired. The cause of that report is unresolved. **[UNCONFIRMED; the forum evidence is conflicting]**
- Expect the remaining rules from Q1 to apply: 6 months unused, revocation, and the 100-token cap.
- Source: [Expiration rules](https://developers.google.com/identity/protocols/oauth2#expiration), plus Google Ads API forum threads (secondary).

### 4. Google Health API specifics

- Source: [Migration guide](https://developers.google.com/health/migration) (accessed 2026-11-30).
- The legacy Fitbit Web API was shut off on 2 Nov 2026 (HTTP 410), per the [About page](https://developers.google.com/health/about), as reported by search. Old Fitbit tokens can't be transferred, so users must re-consent.
- The account must be linked via the Google Health mobile app. Otherwise the API returns `400 FAILED_PRECONDITION / ACCOUNT_NOT_LINKED`. Legacy Fitbit accounts must be moved to a Google Account first.
- Account IDs changed from a 6-character code to `healthUserId` (call `users.getIdentity`).
- Quota note in the guide: 10,000 sign-ups or re-authentications per 24 hours. It is irrelevant here.
- The guide doesn't say anything about unverified apps or personal use.

### 5. Alternatives if production isn't viable

1. **Stay in Testing and re-authenticate about every 6 days.** The app already warns in the sidebar and Settings, and the reconnect flow returns to Settings and auto-syncs (commit `7ac248f`). Cost: one click and one Google consent roughly weekly. Improvement ideas, which are not yet built:
   - Show a countdown from the token's issue date, so the warning fires 1–2 days before expiry.
   - Add a scheduled reminder or notification.
2. **A new Personal-mode project** (Q2). It needs a new client ID and one re-consent.
3. **Apply for verification and CASA.** Disproportionate for one user.

## Step-by-step in Google Cloud Console (if switching)

Console labels may have changed; re-read each screen before clicking.

1. Open the Cloud Console and select the OAuth project. Go to **Google Auth Platform (or APIs & Services) > Audience**.
2. Confirm the User type is **External**. Read the scope table and note how Console labels each of the four scopes.
3. **Option A, In production (current project):** click **Publish app** and confirm. The status changes from Testing to In production.
4. **Option B, Personal mode:** look for a personal-use or Personal mode option when creating the project and OAuth client. Per Google, it can't be undone. **[Console path UNCONFIRMED]**
5. Don't submit for verification, unless you want to pursue it.
6. In FitBit Port, open Settings and click **Reconnect**. In Google's consent flow you will probably see "Google hasn't verified this app". Choose **Advanced > Go to (app) (unsafe)** and grant all four scopes.
7. Verify. After 8 or more days, confirm sync still works with no expiry warning.
8. If the token still expires at 7 days, the switch didn't take effect. Check the Audience page status, and that the token was issued after the switch.

## Risks and caveats

- Publishing is hard to undo. Personal mode is explicitly permanent.
- The 100-user lifetime cap uses up a slot per new user. For one user this isn't an issue.
- Restricted scopes in an unverified app breach policy only if the app is distributed. Keep it strictly personal and local.
- Google may change unverified-app policy (it did, per the "policy enforcement change" grace period on the [Unverified apps page](https://support.google.com/cloud/answer/7454865)).
- Moving to production exposes the app to the other expiry rules: 6 months unused, and revocation.
- A change to the requested scopes may trigger re-consent or re-verification.

## Open uncertainties

- Per-scope sensitive vs restricted labels for the four scopes. Only the general statement "most are restricted" was confirmed.
- Whether the Health API actually allows an unverified production app with restricted scopes for the developer. Google's general docs say yes. The Health docs are silent.
- Whether production-unverified tokens last until revoked. No official statement, and forum reports conflict.
- Whether Personal mode is available for this project or scope set, and its exact Console path.
- The 2 Nov 2026 shutdown date comes from a search summary of the About page, not a direct read.
