import Foundation
import WidgetKit
import UserNotifications

// Compiled into both targets: the widget extension (its intents and the Control) and the app (Siri's App Intents,
// App/ZadVoice.swift), so a log made by voice follows exactly the widget's rules and queue. Added to both targets by
// scripts/ios/add-widget-target.rb. Moved here unchanged from ZadWidget.swift (Dec 2026).

// MARK: - Actions (shared by the widget intents and the Control)

enum ZadActions {
    /// Queue a log for `prayer` on `date` if the widget would offer that action right now (the prayer's time
    /// is in and it isn't logged). The widget then redraws from the queue at once and moves on to the next prayer
    /// (no Undo on the widgets: a mistaken tap is put right in the app). Async: it waits until the prayer's reminders
    /// are gone (the intent's perform() awaits it, so the extension isn't suspended before the notification centre
    /// has answered).
    @discardableResult
    static func log(date: String, prayer: String, status: String, src: String, now: Date = Date()) async -> Bool {
        let snap = SnapshotStore.load()
        let added = PendingStore.append { pending -> PendingLog? in
            guard let m = WidgetModel.build(snap, pending: pending, now: now, respectTimesOnly: false),
                  m.isNow, m.focusP == prayer, m.focusDate == date else { return nil }
            switch (status, m.action) {
            case ("ontime", .buttons), ("congregation", .buttons), ("remember", .remembrance):
                return PendingLog(date: date, prayer: prayer, status: status,
                                  at: (now.timeIntervalSince1970 * 1000).rounded(), src: src)
            default:
                return nil
            }
        }
        if added != nil { await cancelRemindersAndWait(date: date, prayer: prayer) }
        reloadAll()
        return added != nil
    }

    /// cancelReminders, returning once every removal has been asked for (the pending and delivered lookups answer
    /// asynchronously): for App Intents, whose perform() must not return before that.
    static func cancelRemindersAndWait(date: String, prayer: String) async {
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            cancelReminders(date: date, prayer: prayer) { done.resume() }
        }
    }

    /// A one-tap log cancels that prayer's reminders ("has begun", "ends soon") at once, scheduled or showing,
    /// instead of leaving them until the app next opens and reschedules. The app writes which ids belong to which
    /// prayer after every reschedule (src/notify.js reminderMap → ZadWidgetsPlugin.setReminders): App Group
    /// UserDefaults "reminders", a JSON string { "YYYY-MM-DD|Fajr": [1004, 2004] }. @capacitor/local-notifications
    /// names each request by its id ("1004"). An app extension shares its app's notification centre.
    /// The prayer then leaves the map, so a Snooze on a copy still somewhere only puts it away (ZadSnooze.stillOpen);
    /// the app's next reschedule writes the map afresh. The map's read-modify-write is under the queue's lock
    /// (PendingStore.withLock, the flock the app's setReminders takes too), so two logs at once, or a log and the app
    /// writing a new map, can't undo each other. Never call this inside withLock: the lock isn't re-entrant. Then any
    /// other request about that prayer the map doesn't list (by the plugin's cap_extra { p, date }) goes too;
    /// `completion` runs on the main queue once that is done (a background notification action waits for it before
    /// telling iOS it has finished; App Intents await cancelRemindersAndWait).
    static func cancelReminders(date: String, prayer: String, completion: (() -> Void)? = nil) {
        let centre = UNUserNotificationCenter.current()
        let defaults = UserDefaults(suiteName: SnapshotStore.appGroup)
        let key = "\(date)|\(prayer)"
        let names: [String] = PendingStore.withLock { () -> [String] in
            guard let s = defaults?.string(forKey: "reminders"),
                  let data = s.data(using: .utf8),
                  var map = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                  let ids = map[key] as? [Any] else { return [] }
            map.removeValue(forKey: key)
            if let out = try? JSONSerialization.data(withJSONObject: map),
               let json = String(data: out, encoding: .utf8) {
                defaults?.set(json, forKey: "reminders")
            }
            return ids.compactMap { ($0 as? NSNumber).map { "\($0.intValue)" } }
        }
        if !names.isEmpty {
            centre.removePendingNotificationRequests(withIdentifiers: names)
            centre.removeDeliveredNotifications(withIdentifiers: names)
        }
        let about: (UNNotificationContent) -> Bool = { content in
            guard let x = content.userInfo["cap_extra"] as? [String: Any] else { return false }
            return (x["p"] as? String) == prayer && (x["date"] as? String) == date
        }
        let group = DispatchGroup()
        group.enter()
        centre.getPendingNotificationRequests { requests in
            let names = requests.filter { about($0.content) }.map { $0.identifier }
            if !names.isEmpty { centre.removePendingNotificationRequests(withIdentifiers: names) }
            group.leave()
        }
        group.enter()
        centre.getDeliveredNotifications { shown in
            let names = shown.filter { about($0.request.content) }.map { $0.request.identifier }
            if !names.isEmpty { centre.removeDeliveredNotifications(withIdentifiers: names) }
            group.leave()
        }
        if let completion = completion {
            group.notify(queue: .main, execute: completion)
        }
    }

    /// Queue a sunnah chip tick (on) or clear for `prayer` on `date` ("witr" with ʿIshāʾ). Ticking waits for the
    /// prayer to begin (as the app); clearing is always allowed. No reminders cancelled:
    /// the chip is its own undo, and the fard may still be open. The app merges it (src/pending.js, status "sunnah").
    @discardableResult
    static func toggleChip(date: String, prayer: String, chip: String, on: Bool, src: String = "widget", now: Date = Date()) -> Bool {
        guard date.range(of: "^\\d{4}-\\d{2}-\\d{2}$", options: .regularExpression) != nil,
              WidgetModel.prayers.contains(prayer),
              chip.range(of: "^[a-z0-9-]{1,40}$", options: .regularExpression) != nil,
              chip != "witr" || prayer == "Isha" else { return false }
        let snap = SnapshotStore.load()
        let added = PendingStore.append { _ -> PendingLog? in
            if on && !WidgetModel.begun(snap, date: date, prayer: prayer, now: now) { return nil }
            return PendingLog(date: date, prayer: prayer, status: "sunnah", at: (now.timeIntervalSince1970 * 1000).rounded(),
                              src: src, chip: chip, on: on)
        }
        reloadAll()
        return added != nil
    }

    /// The single-action surfaces (the Control): log the open prayer On time; on Jumuʿah (Zuhr shown as Jumuʿah)
    /// in congregation, as the one tap in the app does (owner, 31 Dec 2026).
    @discardableResult
    static func logCurrentOnTime(src: String, now: Date = Date()) async -> Bool {
        guard let m = WidgetModel.build(SnapshotStore.load(), pending: PendingStore.load(), now: now, respectTimesOnly: false),
              m.isNow, m.action == .buttons else {
            reloadAll()
            return false
        }
        return await log(date: m.focusDate, prayer: m.focusP, status: m.focusJumuah ? "congregation" : "ontime", src: src, now: now)
    }

    static func reloadAll() {
        WidgetCenter.shared.reloadAllTimelines()
        if #available(iOS 18.0, *) {
            ControlCenter.shared.reloadAllControls()
        }
    }
}
