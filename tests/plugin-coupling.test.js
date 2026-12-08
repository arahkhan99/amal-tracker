// The native code leans on @capacitor/local-notifications internals (code review, 7 Dec 2026):
// - android/.../widget/ReminderCanceller.java: the TimedNotificationPublisher PendingIntent shape and the plugin's
//   "NOTIFICATION_STORE" prefs, so a one-tap log from a widget cancels that prayer's reminders at once;
// - android/.../MainActivity.java: the plugin's intent extras (incl. its spelling "LocalNotficationObject"), so an
//   old notification tap isn't replayed as a new log.
// Both were checked against 8.3.1. Upgrading the plugin fails this test on purpose: recheck those two files
// against the new version's LocalNotificationManager / NotificationStorage / TimedNotificationPublisher, then
// update CHECKED below.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const CHECKED = "8.3.1";
describe("@capacitor/local-notifications internals the native code relies on", () => {
  it(`the installed plugin is the version the native code was checked against (${CHECKED})`, () => {
    const v = JSON.parse(readFileSync("node_modules/@capacitor/local-notifications/package.json", "utf8")).version;
    expect(v, "recheck ReminderCanceller.java and MainActivity.java against the new plugin, then update CHECKED").toBe(CHECKED);
  });
  it("the names the native code uses still exist in the plugin's Android source", () => {
    const dir = "node_modules/@capacitor/local-notifications/android/src/main/kotlin/com/capacitorjs/plugins/localnotifications/";
    expect(readFileSync(dir + "NotificationStorage.kt", "utf8")).toContain('"NOTIFICATION_STORE"');
    expect(readFileSync(dir + "TimedNotificationPublisher.kt", "utf8")).toContain("class TimedNotificationPublisher");
  });
});
