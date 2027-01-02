# Zad: guide for testers

Thank you for helping test Zad before it goes public on Google Play.

Google asks a new app to be tested by at least 12 people for 14 days in a row before it can be published.
You don't need to do anything special: use Zad a little each day, try the things below, and tell us what goes wrong.

## 1. Join the test

You need an Android phone and the Google account you use on the Play Store.

1. Send your Gmail address (the one on your phone's Play Store) to the person who invited you.
2. Once you're added, open the test link on your phone: **TODO(owner): opt-in link from Play Console**
3. Tap **Become a tester**, then **Download it on Google Play** and install Zad.
4. Keep Zad installed, and stay in the test, for **at least 14 days in a row**. Leaving the test and joining again starts your 14 days again.

The link can take a few hours to work after you're added. If Play says the app isn't available, wait a little and try again.

## 2. What Zad is

Zad is a free app for your five daily prayers. Log each prayer, keep count of the prayers and fasts you need to make up (qadāʾ),
count tasbīh, keep small personal goals, and read the Qurʾān and adhkār. It works offline, has no ads and no tracking, and
your records stay on your phone unless you turn on cloud backup.

## 3. What to try over 14 days

One or two things a day is plenty. Log your prayers every day as you normally would.

| Day | Try this |
|---|---|
| 1 | Set up Zad (location, reminders). Log today's prayers: tap a prayer, swipe it, and press and hold it for every choice. |
| 2 | Add a Zad widget to your home screen. Log a prayer from the widget, and another from its reminder notification. |
| 3 | Open the tasbīh counter (**Read → Adhkār**). Count by tapping. Then in its settings (the sliders icon) turn on **Count with volume buttons** and count with the volume buttons, also with the screen locked. |
| 4 | Make a goal: **Progress → Goals → New goal**. Add the goals widget if you like. |
| 5 | Open **Read → For today** and tick off a reading. |
| 6 | Open the Qurʾān reader. Use **Go to** to jump to a sūrah or page, add a bookmark (top bar), then find it in **Bookmarks**. |
| 7 | Ramadan preview: **Settings → About**, tap the version number 5 times, then open **Ramadan preview** and pick a day. Look around Today. Logs you make there are real; the preview ends when you close Zad. |
| 8 | Back up: **Settings → Privacy & data → Back up to a file**. Cloud backup (signing in) is optional; try it only if you want a backup. |
| 9 | Press and hold things: a prayer row, a good-deed row, and the Zad icon on your home screen. |
| 10 | Restart your phone. Check that reminders still arrive on time and the widgets still update. |
| 11 | Make the text large: your phone's text size at its largest, and **Settings → Appearance → Text size**. Look for words that are cut off or overlap. Try dark mode too. |
| 12–14 | Use Zad as you normally would. Stay in the test until the 14 days are up (and after, if you're happy to). |

## 4. Report a problem

In Zad: **Settings → Help & feedback → Report a problem** (also in **Settings → About**), and say
what you did, what happened, and what you expected. Tick **Include app version and device** so we know which phone it was.

A screenshot helps a lot: take one (usually power + volume down), then tap **Add a screenshot** in the form. Zad shrinks it
and removes the hidden details before sending. Not signed in? Zad opens your share sheet: pick your email app and send it to
**zadapp.team@gmail.com**.

A mistake in a translation, an āyah, a hadīth or a duʿāʾ: choose **Mistake in content**, or use **Report** in the Qurʾān reader.

## 5. What not to worry about

- The Play Store may show Zad as a test or early-access app. That's expected.
- Updates may come often during the test. Your records stay when Zad updates.
- Prayer times are calculated on your phone. A minute or two's difference from your masjid is normal; follow your masjid.
  If times are off by more than a few minutes, tell us your city and the method in **Settings → Prayer times**.
- You can't leave a public review of a test version. Send feedback in the app or by email instead.
- You can't break anything for anyone else: everything you do stays on your phone.

## 6. Your privacy

- This is the real app. What you log during the test is real data, kept on your phone, and stays when Zad updates.
- Cloud backup is optional. If you turn it on, your records are stored under your own account, and you can delete them at any time
  from **Settings → Privacy & data**.
- Feedback sends only what you write (and your app version and device, if you tick it). Your prayer log and notes are never sent.
- A screenshot may show your records: crop it first if you prefer.
- Full details: [Privacy Policy](https://arahkhan99.github.io/amal-tracker/privacy.html).

## 7. Thank you

Jazākum Allāhu khayran for your time. Your notes make Zad better for everyone who uses it.

Questions at any time: zadapp.team@gmail.com

---

## For the owner (not for testers)

### Invite message (WhatsApp or email)

```text
As-salāmu ʿalaykum [name],

I’ve made Zad, a free app to log your five prayers, keep count of make-ups (qadāʾ), count tasbīh and read the Qurʾān. No ads, no tracking.

Before it goes public on Google Play, Google asks for at least 12 people to test it for 14 days in a row. Could you help?

You need an Android phone. Send me the Gmail address you use on the Play Store and I’ll add you. Then open this link on your phone, tap “Become a tester” and install Zad:
[opt-in link]

Please keep it installed for at least 14 days and use it a little each day. A short guide on what to try:
[guide link]

Jazākum Allāhu khayran.
```

### Play Console steps for the closed test

The rule applies to personal developer accounts created after 13 November 2023. 14 days of testing plus up to about
7 days of review for production access: start the closed test as early as possible.

1. Finish the set-up tasks on the Dashboard (store listing, privacy policy, app access, ads, content rating, target audience,
   Data safety, other declarations). *Check: the Dashboard lists what's left for this app.*
2. Test and release → Testing → Closed testing → **Manage track**.
3. Create a release on the track: upload the signed .aab, add release notes, roll out to the track.
4. Choose the countries where testers live (availability applies to all tracks).
5. Testers tab: an email list (up to 2,000 per list) or a Google Group (testers join the group first).
   Set the feedback email to zadapp.team@gmail.com. Save.
6. Send the changes for review. *Unsure how long: often hours, sometimes a few days for a new account.*
7. Copy the opt-in link (shown only once the release is "Published"; it can take several hours to work) and share it.
8. Keep **12 or more testers opted in for 14 continuous days**. Invite 15–20. Leaving and rejoining restarts a tester's 14 days.
9. Keep a record of feedback and changes; an update or two during the test is fine.
10. Dashboard → **Apply for production**: about your closed test, about your app, about your production readiness.
    Review usually takes seven days or less.
11. After approval, create the production release.

Sources (Play Console Help, read 2 Jan 2027):
[App testing requirements for new personal developer accounts](https://support.google.com/googleplay/android-developer/answer/14151465),
[Set up an open, closed, or internal test](https://support.google.com/googleplay/android-developer/answer/9845334),
[Create and set up your app](https://support.google.com/googleplay/android-developer/answer/9859152),
[Prepare and roll out a release](https://support.google.com/googleplay/android-developer/answer/9859348).
