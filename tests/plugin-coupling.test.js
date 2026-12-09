// The native code leans on @capacitor/local-notifications internals (code review, 7 Dec 2026):
// - android/.../widget/ReminderCanceller.java: the TimedNotificationPublisher PendingIntent shape and the plugin's
//   "NOTIFICATION_STORE" prefs, so a one-tap log from a widget cancels that prayer's reminders at once;
// - android/.../MainActivity.java: the plugin's intent extras (incl. its spelling "LocalNotficationObject"), so an
//   old notification tap isn't replayed as a new log;
// - android/.../widget/ReminderSnooze.java (Snooze 10 min, 8 Dec 2026): rebuilds a reminder the way
//   LocalNotificationManager.buildNotification does (look, tap and button intents, dismiss intent) with a broadcast
//   Snooze button, and re-arms it under the plugin's alarm identity; it uses the plugin's classes and constants
//   directly, so renames fail the build, and the lines below guard what it copies;
// - ios/App/App/ZadWidgetsPlugin.swift ZadSnooze: the plugin's userInfo ("cap_extra", "cap_schedule"), its request
//   ids ("1004"), and Capacitor's NotificationRouter taking the notification delegate when the bridge loads.
// All were checked against 8.3.1. Upgrading the plugin fails this test on purpose: recheck those two files
// against the new version's LocalNotificationManager / NotificationStorage / TimedNotificationPublisher, then
// update CHECKED below.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const CHECKED = "8.3.1";
describe("@capacitor/local-notifications internals the native code relies on", () => {
  it(`the installed plugin is the version the native code was checked against (${CHECKED})`, () => {
    const v = JSON.parse(readFileSync("node_modules/@capacitor/local-notifications/package.json", "utf8")).version;
    expect(v, "recheck ReminderCanceller.java, MainActivity.java, ReminderSnooze.java and ZadSnooze against the new plugin, then update CHECKED").toBe(CHECKED);
  });
  it("the names the native code uses still exist in the plugin's Android source", () => {
    const dir = "node_modules/@capacitor/local-notifications/android/src/main/kotlin/com/capacitorjs/plugins/localnotifications/";
    expect(readFileSync(dir + "NotificationStorage.kt", "utf8")).toContain('"NOTIFICATION_STORE"');
    expect(readFileSync(dir + "TimedNotificationPublisher.kt", "utf8")).toContain("class TimedNotificationPublisher");
  });
  it("what ReminderSnooze.java copies from the plugin's Android notification building", () => {
    const dir = "node_modules/@capacitor/local-notifications/android/src/main/kotlin/com/capacitorjs/plugins/localnotifications/";
    const manager = readFileSync(dir + "LocalNotificationManager.kt", "utf8");
    for (const line of [
      // the look (buildNotification)
      ".setPriority(if (foreground) NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_DEFAULT)",
      "mBuilder.setDefaults(Notification.DEFAULT_ALL)",
      "mBuilder.setVisibility(NotificationCompat.VISIBILITY_PRIVATE)",
      "mBuilder.setOnlyAlertOnce(true)",
      // the tap and button intents (createActionIntents, buildIntent)
      "val intent = buildIntent(localNotification, DEFAULT_PRESS_ACTION)",
      "val pendingIntent = PendingIntent.getActivity(context, id, intent, flags)",
      "id + (notificationAction.id?.hashCode() ?: 0),",
      "R.drawable.ic_transparent,",
      "intent.action = Intent.ACTION_MAIN",
      "intent.addCategory(Intent.CATEGORY_LAUNCHER)",
      "intent.flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP",
      "intent.putExtra(NOTIFICATION_OBJ_INTENT_KEY, localNotification.source)",
      'private const val DEFAULT_PRESS_ACTION = "tap"',
      'dismissIntent.putExtra(ACTION_INTENT_KEY, "dismiss")',
      "val deleteIntent = PendingIntent.getBroadcast(context, id, dismissIntent, deleteFlags)",
      // the alarm (triggerScheduledNotification, setExactIfPossible)
      "notificationIntent.putExtra(TimedNotificationPublisher.NOTIFICATION_KEY, notification)",
      "var pendingIntent = PendingIntent.getBroadcast(context, requestId, notificationIntent, flags)",
      "alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pendingIntent)",
      "alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pendingIntent)",
    ]) expect(manager, line).toContain(line);
    // The publisher posts the Notification it is handed; the boot receiver rebuilds stored ones (so ReminderSnooze re-arms)
    expect(readFileSync(dir + "TimedNotificationPublisher.kt", "utf8")).toContain("notificationManager.notify(id, notification)");
    expect(readFileSync(dir + "LocalNotificationRestoreReceiver.kt", "utf8")).toContain("localNotificationManager.schedule(null, notifications)");
    const storage = readFileSync(dir + "NotificationStorage.kt", "utf8");
    expect(storage).toContain("fun getActionGroup(forId: String): Array<NotificationAction>");
    expect(storage).toContain("fun appendNotifications(localNotifications: List<LocalNotification>)");
  });
  it("what ZadSnooze (iOS) relies on", () => {
    const ios = "node_modules/@capacitor/local-notifications/ios/Sources/LocalNotificationsPlugin/";
    const plugin = readFileSync(ios + "LocalNotificationsPlugin.swift", "utf8");
    expect(plugin).toContain('userInfo["cap_extra"] = extra');
    expect(plugin).toContain('let request = UNNotificationRequest(identifier: "\\(identifier)", content: content, trigger: trigger)');
    expect(readFileSync(ios + "LocalNotificationsHandler.swift", "utf8")).toContain('if var extraDict = userInfo["cap_extra"] as? JSObject');
    expect(readFileSync("node_modules/@capacitor/ios/Capacitor/Capacitor/NotificationRouter.swift", "utf8")).toContain("center.delegate = self");
  });
});
