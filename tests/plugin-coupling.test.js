// The native code leans on @capacitor/local-notifications internals (code review, 7 Dec 2026):
// - android/.../widget/ReminderCanceller.java: the TimedNotificationPublisher PendingIntent shape and the plugin's
//   "NOTIFICATION_STORE" prefs, so a one-tap log from a widget cancels that prayer's reminders at once;
// - android/.../MainActivity.java: the plugin's intent extras (incl. its spelling "LocalNotficationObject"), so an
//   old notification tap isn't replayed as a new log;
// - android/.../widget/ReminderSnooze.java (Snooze 10 min, 8 Dec 2026): rebuilds a reminder the way
//   LocalNotificationManager.buildNotification does (look, tap and button intents, dismiss intent) with a broadcast
//   Snooze button, and re-arms it under the plugin's alarm identity; it uses the plugin's classes and constants
//   directly, so renames fail the build, and the lines below guard what it copies. Since Jan 2027 it also runs the
//   plugin's boot receiver itself (taken out of the merged manifest), so a restart never restores app-opening buttons;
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
      // the plugin's inexact fallback (ReminderSnooze the same, or a 10-minute setWindow: INEXACT_USE_WINDOW, review A9)
      "alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pendingIntent)",
      // the channel: the stored notification's own, else the plugin's "default" (ReminderSnooze.build; review C5)
      "val channelId = localNotification.channelId ?: soundChannelId(localNotification) ?: DEFAULT_NOTIFICATION_CHANNEL_ID",
      'const val DEFAULT_NOTIFICATION_CHANNEL_ID = "default"',
    ]) expect(manager, line).toContain(line);
    // The publisher posts the Notification it is handed
    expect(readFileSync(dir + "TimedNotificationPublisher.kt", "utf8")).toContain("notificationManager.notify(id, notification)");
    const storage = readFileSync(dir + "NotificationStorage.kt", "utf8");
    expect(storage).toContain("fun getActionGroup(forId: String): Array<NotificationAction>");
    expect(storage).toContain("fun appendNotifications(localNotifications: List<LocalNotification>)");
  });
  it("the plugin's boot receiver is run by ReminderSnooze, not by the system (review A8)", () => {
    const dir = "node_modules/@capacitor/local-notifications/android/src/main/";
    // ReminderSnooze.restoreAfterBoot calls it as a plain method, outside a real broadcast: that only works while it
    // finishes inside onReceive (no goAsync) and needs nothing but the context. Its restore: unlocked only, fired
    // one-shots skipped, the rest scheduled again the plugin's way (ReminderSnooze then re-arms ours at once).
    const restore = readFileSync(dir + "kotlin/com/capacitorjs/plugins/localnotifications/LocalNotificationRestoreReceiver.kt", "utf8");
    for (const line of [
      "class LocalNotificationRestoreReceiver : BroadcastReceiver() {",
      "override fun onReceive(context: Context, intent: Intent) {",
      "if (um == null || !um.isUserUnlocked) return",
      "if (!schedule.isPerpetual() && notification.isTriggered()) {",
      "val localNotificationManager = LocalNotificationManager(storage, null, context, config)",
      "localNotificationManager.schedule(null, notifications)",
    ]) expect(restore, line).toContain(line);
    expect(restore).not.toContain("goAsync");
    expect(restore).not.toMatch(/\bintent\./); // it doesn't read the broadcast it is handed
    const snooze = readFileSync("android/app/src/main/java/com/zad/app/widget/ReminderSnooze.java", "utf8");
    expect(snooze).toContain("new LocalNotificationRestoreReceiver().onReceive(c, intent);");
    expect(snooze).toMatch(/new LocalNotificationRestoreReceiver\(\)\.onReceive\(c, intent\);[\s\S]*?\}\s*rearmStored\(c\);/);
    // The plugin declares it under this name, and the app's manifest takes that declaration out of the merged one
    const pluginManifest = readFileSync(dir + "AndroidManifest.xml", "utf8");
    expect(pluginManifest).toContain('android:name="com.capacitorjs.plugins.localnotifications.LocalNotificationRestoreReceiver"');
    const app = readFileSync("android/app/src/main/AndroidManifest.xml", "utf8");
    expect(app).toMatch(/<receiver\s+android:name="com\.capacitorjs\.plugins\.localnotifications\.LocalNotificationRestoreReceiver"\s+tools:node="remove"\s*\/>/);
    // ReminderSnooze hears what it heard (except LOCKED_BOOT_COMPLETED: its restore returns at once while locked)
    const receiver = /<receiver android:name="\.widget\.ReminderSnooze"[\s\S]*?<\/receiver>/.exec(app)?.[0] || "";
    for (const a of pluginManifest.match(/android\.intent\.action\.[A-Z_]+/g).filter(a => a !== "android.intent.action.LOCKED_BOOT_COMPLETED")) {
      expect(receiver, a).toContain(`<action android:name="${a}" />`);
    }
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
