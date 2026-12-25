# Zad: privacy answers for store forms

Reusable answers for Google Play's **Data safety** form and Apple's **App Privacy** labels (and `ios/App/App/PrivacyInfo.xcprivacy`). App: Zad for Android and iPhone, app ID `com.zad.app` on both. The web app is discontinued; GitHub Pages hosts only the landing page and the policy pages.

**Re-audited from the code on 24 Dec 2026** (see `docs/legal/policy-update-2026-12.md`): `src/store.js`, `src/cloud.js`, `src/platform.js`, `src/geo-cities.js`, `src/travel.js`, `src/crash.js`, `src/feedback.js`, `src/widget-bridge.js`, `src/widgets.js`, `src/pending.js`, `src/voice.js`, `src/shortcuts.js`, `src/notify.js`, `src/hijri-committees.js`, `src/views/consent.js`, `src/views/onboarding.js`, `src/views/tools/quran.js`, `firestore.rules`, the Android manifest and widget/tile/notification code, and the iOS widget, App Intents, entitlements and privacy manifest. Re-check this file whenever any of those change.

Public pages: privacy `https://arahkhan99.github.io/amal-tracker/privacy.html`, consumer health data `.../health-data.html`, terms `.../terms.html`, account deletion `.../delete-account.html`, licences `.../licenses.html`. (`health-data.html` and `licenses.html` must be added to `.github/workflows/pages.yml` before they are deployed.)

## Basics

- Everything is stored on the device by default (WebView `localStorage`, key `amal-tracker-v1`, plus small helper keys). Both stores count data as **collected** only when it leaves the device, so local-only data isn't declared.
- **On-device only, never collected** (no declaration needed, but the policy describes them):
  - Widget snapshot and one-tap queue: Android SharedPreferences `zad_widgets` (`snapshot`, `pendingLogs`, `reminders`, `shortcuts`); iOS App Group `group.com.zad.app` UserDefaults (`snapshot`, `pendingLogs`, `reminders`) and `zadQuickActions`. The snapshot holds a few days' prayer times, statuses, **excused flags**, today's deeds, make-up count and gender. No native code makes a network request.
  - Quick Settings tile, ongoing "Now" notification (off by default), reminder Snooze (re-posted locally), app-icon shortcuts.
  - Siri / App Intents (iOS 17+): run on the device (`openAppWhenRun = false`, `authenticationPolicy = .alwaysAllowed`), read the App Group snapshot and queue a log (`src: "siri"`). No `INInteraction`/donations. Apple processes the voice request and the reply dialog under its own policy; that is not collection by the developer.
  - **City search** (Settings → Location → Choose a city, and set-up): done on the phone over the bundled GeoNames city list `public/geo/cities.json` (`src/geo-cities.js`, loaded from the app's own files on the first search). The search text is **never sent anywhere** and not stored. When a BigDataCloud lookup fails, `cityName()` names the place from the same list (nearest town within 30 km), also on the phone.
  - Place-name cache `zad-geo-names` (up to 60 ~5 km cells, 180-day TTL), committee cache `zad-hijri-committees`, the Qurʾān reader's random per-phone label `zad-dev`.
- **Data leaves the device only in these cases:**
  1. **Cloud backup** (optional; Google sign-in, Sign in with Apple built but hidden until `APPLE_READY` in `src/views/consent.js` is true). Explicit consent checkbox first. The whole tracker state goes to Cloud Firestore `users/{uid}` and `users/{uid}/years/{yyyy}`; Firebase Auth keeps the account.
  2. **Feedback** while signed in: Firestore `feedback/{id}` with uid. Signed out: the user's own mail app.
  3. **Moon-sighting committee** (signed in, if the user follows one): reads `hijriCommittees/*`; invited editors write months with `updatedBy` = uid.
  4. **Place name** (BigDataCloud): the phone's own current position, rounded to 2 dp, only when no cached name for that ~5 km cell exists (or it is older than 180 days). Triggered by "Use my current location" and by the travel check (`src/travel.js`: on start/foreground, at most every 10 min, only if permission is already granted, updates past **3 km**; on by default for GPS-chosen locations; never in the background).
  5. **Crash reports** (Firebase Crashlytics): **opt-in** (this phone's answer, localStorage `zad-crash-reports` via `store.crashChoice()`, must be true; asked in set-up "Help us fix bugs?"; native auto-collection disabled in the manifest/Info.plist until enabled). Currently linked into the **Android** build only (`CapApp-SPM/Package.swift` has no Crashlytics), so iOS neither asks nor shows the switch (`crash.js crashSupported`). Since 24 Dec 2026 the answer is per phone: never backed up, synced, merged or restored.
- **Location is rounded to about 1 km** (`roundCoord()` in `src/util.js`, 2 decimals, at most ~785 m off). Google Play counts this as **Precise location** (Play's "approximate" is ≥ 3 km²); Apple counts it as **Coarse Location** (fewer than 3 decimals). See open question 3.
- No ads, no analytics, no advertising ID, no tracking. Nothing is sold. No Firebase Analytics (`IS_ANALYTICS_ENABLED false`, no analytics dependency).
- All network traffic is HTTPS (Firebase, BigDataCloud, GitHub Pages).
- Firestore rules: only the signed-in owner can read or write `users/{uid}/**`; feedback is create-only plus read/delete of one's own; committees are readable by signed-in users and writable by listed editors only. Tests: `npm run test:rules`.
- Firestore location: `nam5` (United States multi-region).
- Account deletion (`deleteAccount()` in `src/cloud.js`): deletes the user's `feedback` docs, all `years/*`, `users/{uid}`, revokes the Apple token (Apple users), then deletes the Auth user. Committee `updatedBy` entries are **not** deleted.

## Data types

"Collected" = leaves the device. "Linked" = tied to the person's identity (the Firebase uid / Google or Apple account).

| Data | Where it comes from | Collected? | Linked? | Tracking? | Shared? | Encrypted in transit? | Deletable? | Optional? | Purpose |
|---|---|---|---|---|---|---|---|---|---|
| **Name** (typed for the greeting, or first name from Google/Apple at first sign-in) | User / sign-in | Only with cloud backup | Yes | No | No | Yes | Yes | Yes | App functionality; backup and sync |
| **Name** (Google profile / Apple name) in Firebase Auth | Sign-in | Only with cloud backup | Yes | No | No | Yes | Yes | Yes | Account management |
| **Email address** (Google email, Apple email or private relay) | Firebase Auth; optional reply email on feedback (pre-filled with the sign-in email unless it is a relay address) | Only with cloud backup / signed-in feedback | Yes | No | No | Yes | Yes | Yes | Account management; developer communications |
| **User ID** (Firebase uid) | Firebase Auth | Only with cloud backup | Yes | No | No | Yes | Yes | Yes | Account management; keys the user's documents |
| **Location**: rounded coordinates and place label | Device location (rounded at once) or a searched city | Yes: (a) to BigDataCloud for the place name, not stored by us; (b) in Firestore settings with cloud backup | (a) No (b) Yes | No | No (service provider / user-initiated) | Yes | (b) Yes | Yes (city search instead; skip in onboarding) | App functionality |
| **City search text** | Typed by the user | **No.** Searched on the phone (bundled GeoNames list); nothing is sent or stored | n/a | n/a | n/a | n/a | n/a | n/a | App functionality |
| **Religious practice**: prayer, sunnah, Witr, remembrance, good-deeds, Qurʾān reading (pages, active seconds per phone label, goal), make-ups, madhhab, provisions/levels | User | Only with cloud backup | Yes | No | No | Yes | Yes | Yes | App functionality; backup and sync |
| **Excused days** (ḥayḍ/nifās): `day.excused`, `excusedMode.since`, prayers logged "excused", remembrance on excused days | User | Only with cloud backup | Yes | No | No | Yes | Yes | Yes (Settings → Excused days) | App functionality. **Health data** (GDPR Art. 9; WA/NV/CT consumer health data) |
| **User content**: deed notes, day notes, custom deed names, tool progress | User | Only with cloud backup | Yes | No | No | Yes | Yes | Yes | App functionality |
| **Agreement records**: `profile.consent` {version, at}; `profile.dataConsent` {version, at, scope "cloud-backup-sensitive"} | Written when the user ticks "I agree that Zad may store this, including religious and health information" and signs in (before the first upload), or taps Continue on the re-consent sheet | Only with cloud backup | Yes | No | No | Yes | Yes | Yes | Account management (consent record) |
| **Settings** (reminders, methods, Hijri, committee followed, widgets options, app lock on/off, crash-report choice) | User | Only with cloud backup | Yes | No | No | Yes | Yes | Yes | App functionality |
| **Crash data** (Crashlytics): scrubbed error message, stack frames, keys `app_version`, `view`, `platform`, `theme`, device model/OS/state, Crashlytics installation UUID and Firebase installation ID, IP | Crashlytics SDK (Android build) | Yes, **only after opt-in** | **No** (no `setUserId`) | No | No (processor) | Yes | Auto-deleted after 90 days; unsent reports deleted when turned off | Yes (off by default) | App stability (Play "Analytics"; Apple "App Functionality") |
| **Feedback**: message, type, item/parts, optional email; app version, platform, device model only while the box is ticked | User | Signed in: Firestore `feedback/{id}` with uid. Signed out: user's mail app | Yes | No | No | Yes | Yes (deleted with the account; or on request; otherwise ≤ 12 months after handled) | Yes | Developer communications / customer support |
| **Committee edits** (invited editors only): `startDate`, `note`, `updatedBy` uid, `updatedAt` | Editor | Yes | Yes | No | No (visible to signed-in users as dates only; uid not shown in the app) | Yes | On request | Yes | App functionality |
| Biometrics | Android BiometricPrompt / Face ID, Touch ID | **No.** Only success or failure reaches the app | n/a | n/a | n/a | n/a | n/a | n/a | App lock |
| Widgets, tile, notifications, shortcuts, Siri | On device | **No** | n/a | n/a | n/a | n/a | n/a | n/a | Logging and display |
| Backup/CSV files | Settings → Back up to a file / Export my data | No (system share sheet; the user picks the destination) | n/a | n/a | n/a | n/a | n/a | n/a | User export |

Note 1. Play's "sharing" excludes transfers to service providers that process data on your behalf and transfers the user starts for a specific result. BigDataCloud calls fit both: **not shared**. They are still **collected**, processed ephemerally on our side.

## Third-party services

| Service | Used by | Receives | When |
|---|---|---|---|
| Firebase Authentication (Google) | App (native Google sign-in; Apple sign-in when enabled) | ID token, then keeps email, uid, display name, photo URL, provider, created and last-sign-in times; IP; app-verification signals | Only when the user turns on cloud backup |
| Cloud Firestore (Google Cloud, `nam5`) | App (Firebase JS SDK in the WebView, memory cache only) | Full tracker state, yearly day logs, `updatedAt`/`savedAt`, `rev`/`n` change counters; feedback; committee reads/edits | While signed in; sync ~3 s after a change, on start/foreground (random 0–20 s delay) and when back online |
| Firebase Crashlytics (Google) | Android app (iOS once linked) | See the crash-data row | Only after opt-in |
| Sign in with Google / Sign in with Apple | App | Sign-in request; Apple token revoked on account deletion | Sign-in, re-confirmation, deletion |
| BigDataCloud (`api.bigdatacloud.net/data/reverse-geocode-client`) | `src/platform.js` `cityName()` | Coordinates rounded to 2 dp, IP, user agent | Place name needed for an uncached ~5 km cell |
| Apple Siri | iOS App Intents | Voice phrase and Zad's reply dialog (Apple's processing) | User invokes Siri / Shortcuts |
| Firebase App Distribution / App Tester, TestFlight | Test builds only | Tester email and device info collected by Google/Apple | Testers. Not a Data safety item |
| GitHub Pages | Landing and policy pages only | IP, user agent | Opening the pages |
| Google Fonts | **Only the policy pages** (`public/*.html`, `site/index.html`) | IP, user agent, referrer | Opening a policy page. The app bundles its fonts (`@fontsource`, `public/quran/fonts`) |

The app downloads **no remote content**: Qurʾān text, layouts, translation and fonts are bundled (`src/tools/quran-data.js` loads relative `quran/` paths), and so is the city list (`src/geo-cities.js` loads the relative `geo/cities.json`).

## Google Play Data safety form

**Data collection and security**
- Does your app collect or share any of the required user data types? **Yes.**
- Is all of the user data collected by your app encrypted in transit? **Yes.**
- Do you provide a way for users to request that their data is deleted? **Yes.** Deletion URL: `https://arahkhan99.github.io/amal-tracker/delete-account.html`. In-app: Settings → Delete my account.

**Data types to declare**

| Play category → type | Collected | Shared | Ephemeral | Required / optional | Purposes |
|---|---|---|---|---|---|
| Personal info → **Name** | Yes | No | No | Optional | App functionality, Account management |
| Personal info → **Email address** | Yes | No | No | Optional | Account management, Developer communications |
| Personal info → **User IDs** | Yes | No | No | Optional | Account management, App functionality |
| Personal info → **Religious or political beliefs** | Yes | No | No | Optional | App functionality |
| Health and fitness → **Health info** (excused days) | Yes | No | No | Optional | App functionality |
| Location → **Precise location** (2 dp rounding, < 3 km²) | Yes | No | No | Optional | App functionality |
| App activity → **Other user-generated content** (notes, custom deeds, feedback messages) | Yes | No | No | Optional | App functionality, Developer communications |
| App activity → **Other actions** (prayer/deed check-ins, Qurʾān reading pages and time, make-ups, settings, agreement records) | Yes | No | No | Optional | App functionality |
| App info and performance → **Crash logs** | Yes | No | No | Optional (opt-in) | Analytics |
| App info and performance → **Diagnostics** | Yes | No | No | Optional (opt-in) | Analytics |
| App info and performance → **Other app performance data** (app version, platform, device model on feedback when ticked) | Yes | No | No | Optional | Developer communications |
| Device or other IDs → **Device or other IDs** (Crashlytics installation IDs) | Yes | No | No | Optional (opt-in) | Analytics |

Do not declare: Approximate location (the app has one rounded location, Precise under Play's rule), Financial info, Fitness info, Messages, Photos and videos, Audio, Files and docs, Calendar, Contacts, Web browsing, App interactions, In-app search history (city search runs on the phone; the text never leaves it and is not stored).

For every declared type: **not** used for Advertising or marketing, Fraud prevention or Personalization; **not** sold; **not** used for tracking.

Also in Play Console: **Health apps** declaration (not a health app; has a menstruation-related "excused days" religious record; no medical features); **Target audience** 13+ (not children; revisit before family profiles); **Content rating** questionnaire (no user-to-user interaction or sharing; no location sharing).

## Apple App Privacy (App Store Connect) and `PrivacyInfo.xcprivacy`

Data used to track you: **none**.

**Data linked to you**, purpose **App Functionality** (plus **Developer's Advertising or Marketing: no**; **Analytics: no**):
- Contact info → **Name**, **Email address** (also purpose Customer Support for the feedback reply email)
- Identifiers → **User ID**
- Location → **Coarse Location** (not Precise)
- Health & Fitness → **Health** (excused days)
- Sensitive info → **Sensitive Info** (religious practice)
- User content → **Other User Content** (notes, custom deeds), **Customer Support** (feedback)
- Other data → **Other Data Types** (settings, agreement records)

**Data not linked to you** (only if the iOS build includes Crashlytics; it currently does not, see `docs/build/crashlytics.md`): Diagnostics → **Crash Data**, **Other Diagnostic Data**, purpose **App Functionality**, not tracking.

`PrivacyInfo.xcprivacy` today lists UserID, EmailAddress, Name, CoarseLocation, OtherUserContent, SensitiveInfo, OtherDataTypes (all linked, not tracking, AppFunctionality) and the UserDefaults (CA92.1) and file-timestamp (C617.1) reasons. **To add on the Mac:** `NSPrivacyCollectedDataTypeHealth` (linked, not tracking, AppFunctionality), `NSPrivacyCollectedDataTypeCustomerSupport` (linked), and, when Crashlytics is linked into the iOS build, `NSPrivacyCollectedDataTypeCrashData` and `NSPrivacyCollectedDataTypeOtherDiagnosticData` (not linked). Fix the comment that says the city lookup is "not linked" while CoarseLocation is marked linked (linked is correct because the backup is linked).

## Open questions before submitting

1. **Firebase SDK disclosures.** Check https://firebase.google.com/docs/android/play-data-disclosure for Firebase Authentication (reCAPTCHA / app verification) and Crashlytics. If Auth lists Device or other IDs or App info and performance, add them with purpose "Fraud prevention, security and compliance".
2. **In-app account deletion:** done (Settings → Delete my account and the web page).
3. **Precise vs approximate:** keep 2-dp rounding; Play **Precise**, Apple **Coarse**. Keep `roundCoord()` on every path that saves or sends coordinates.
4. **Sign in with Apple:** built (`signInWithApple`, token revocation on delete, `com.apple.developer.applesignin` entitlement) but hidden (`APPLE_READY = false`). App Store Guideline 4.8 expects it whenever Google sign-in is offered on iOS. Enable before App Store review. No label change needed.
5. **Crashlytics on iOS:** asked in iOS set-up but not linked into the iOS build, so a "Yes" does nothing there. Either link it (then declare Crash Data) or hide the question on iOS.
6. **Policy pages inside the APK:** `public/*.html` are copied into the app's assets. The app opens the hosted URLs in the browser (`pageUrl()`), so the bundled copies are not shown; if that changes, they would load Google Fonts from inside the app.

## Change list from the 24 Dec 2026 audit

Do these in the consoles and on the Mac before the next submission:
1. Play Data safety: crash/diagnostics/device-ID rows now **Optional** (opt-in); add Developer communications to Email and Other UGC; add Other app performance data (feedback device details); keep Health info.
2. Apple: add Health and Customer Support; Crash Data only when linked on iOS.
3. `PrivacyInfo.xcprivacy`: add Health and Customer Support (and Crash/Other diagnostics when linked).
4. Publish `health-data.html` and `licenses.html` (workflow file list) and link the health-data page in the app (About list and the consent block).
5. Enable Sign in with Apple before App Store review.
