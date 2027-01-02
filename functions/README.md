# Zad Cloud Functions

Nothing here is deployed yet. Every deploy below is for the owner to run and approve.

## What they do

| Function | When | What |
|---|---|---|
| `deleteUserDataOnAuthDelete` | A Firebase Auth account is deleted (in the app, in the Firebase console or with the Admin SDK) | Deletes `users/{uid}` with all its subcollections (`years/*`, `meta/head`, anything else) and every `feedback/*` document with that `uid`. Finishes an in-app deletion (`src/cloud.js` `deleteAccount`) that stopped halfway. Failures are retried for up to 7 days; deleting again is harmless. |
| `sweepDeletedUsers` | Mondays 03:30 UTC | The backstop. Lists `users/` (also main documents that are gone but still have subcollections) and checks the uids against Auth, 100 at a time. It deletes data only for uids that Auth no longer has, and asks Auth a second time before each delete. This covers data another phone re-uploaded after the deletion (a deleted account's sign-in token stays valid for up to an hour), a trigger that failed for good, and accounts deleted before this was deployed. At most 100 users per run. If more than half of the uids it checked (20 or more) are missing from Auth, it deletes nothing, because that looks like the wrong project, not deleted accounts. |

The logic is in `lib.js` (no Firebase imports; tested by `tests/functions-delete.test.js`). `index.js` wires it up. Logs hold counts only, never a uid or any user data. A run that stopped, hit the 100 limit or had failures logs the warning `sweep needs a look`.

Region `us-central1`: the Firestore database is in `nam5` (US multi-region), which includes us-central1.

Versions: firebase-functions 7, firebase-admin 14, Node.js 22. The delete trigger is 1st gen (`firebase-functions/v1` `auth.user().onDelete`), because that one is generally available. The 2nd gen `onUserDeleted` (`firebase-functions/v2/identity`) exists, but the Firebase docs still call it a Preview. 1st gen supports Node.js 22 at most. Google deprecates Node.js 22 on 2027-04-30 and decommissions it on 2027-10-31. Before then, either move the trigger to `onUserDeleted` once it is GA and set `engines.node` to 24, or use Node.js 24 on 1st gen if Google adds it.

## Deploy (owner)

You need the Blaze (pay as you go) plan. The cost is tiny. Cloud Functions includes 2 million free invocations a month, and this trigger runs once per deleted account. Cloud Scheduler gives 3 jobs free per billing account. The weekly sweep costs about one Firestore read per user.

From the repo root (`firebase` is also available as `npx firebase`, since firebase-tools is a dev dependency):

```
firebase login
cd functions
npm ci
cd ..
firebase deploy --only functions --project amal-tracker-cfe23
```

The first deploy asks to enable some APIs (Cloud Functions, Cloud Build, Artifact Registry, Cloud Run, Eventarc, Pub/Sub, Cloud Scheduler). It also asks how long to keep container images; the default of 1 day is fine. If a function later fails with `PERMISSION_DENIED`, give its runtime service account the roles Cloud Datastore User and Firebase Authentication Admin.

### Firestore rules and indexes (a separate deploy)

```
npm run test:rules
firebase firestore:indexes --project amal-tracker-cfe23
firebase deploy --only firestore:rules,firestore:indexes --project amal-tracker-cfe23
```

`firestore:indexes` prints what is live now. The deploy never deletes an index or override that is missing from `firestore.indexes.json`; it only lists them. Don't add `--force`. The file has no composite indexes. It exempts fields that are big and never queried from single-field indexing: `users`: state, savedAt, updatedAt, rev, n; `years`: days, savedAt; `meta`: rev, n, savedAt. `feedback.uid` stays indexed because the deletion queries it.

### App Check (console only; the app doesn't ship the App Check SDK yet)

1. Firebase console → App Check → Apps. Register each app: Android with Play Integrity (it needs the SHA-256 of the app signing key, from Play Console → App integrity), iOS with App Attest (DeviceCheck as the fallback), and the web app with reCAPTCHA Enterprise.
2. App Check → APIs → Cloud Firestore: leave it in monitor mode (unenforced) and watch the verified/unverified request numbers.
3. Enforce only after an app version with the App Check SDK has shipped and nearly all requests show as verified. Enforcing before that blocks every sync.

### Budget alert

Google Cloud console → Billing → Budgets & alerts → Create budget. Pick project amal-tracker-cfe23 and a small amount (for example $5 a month), with email alerts at 50 %, 90 % and 100 %. A budget only alerts you; it doesn't stop spending.

## Test locally

Unit tests (no `functions/node_modules` needed), from the repo root:

```
npx vitest run tests/functions-delete.test.js
```

The emulators run without any real project. Run `npm ci` in `functions/` first, then from the repo root:

```
npx firebase-tools emulators:start --only functions,firestore,auth --project demo-zad
```

Point the Admin SDK (or a script run with `emulators:exec`) at the emulators: `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080`, `FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099`. Create a user, write `users/{uid}`, `users/{uid}/years/2026`, `users/{uid}/meta/head` and a `feedback` document with that uid. Delete the user: the functions emulator runs `deleteUserDataOnAuthDelete`, logs `user data deleted {"feedback":1}` and all of it is gone. The emulator skips the weekly sweep, because it has no Pub/Sub emulator. Call `sweepOrphans` from `lib.js` directly to try it.
