import Foundation
import Capacitor
import WidgetKit
import UIKit
import UserNotifications

/// Bridge from the web app to the home-screen and lock-screen widgets and the Control (src/widget-bridge.js,
/// src/pending.js).
/// - setSnapshot({ json }) stores the widget snapshot (src/widgets.js buildSnapshot) in the App Group's
///   UserDefaults and asks WidgetKit to redraw. The widget extension (ios/App/ZadWidget) reads only this.
/// - getPending() → { logs: [...] } returns the one-tap logs the widgets / Control queued, and
///   clearPending({ ids: [...] }) removes the ones the app has merged.
///   Since 31 Dec 2026 getPending also returns `tasbih` (the tasbīh +1 widgets' queue, "tasbihQueue"), clearPending
///   clears ids from both queues, and setSnapshot drops the tasbīh entries the snapshot lists in tasbih.merged.
///   Since 2 Jan 2027 the same for `goals` (the Goals widget's +1 / ✓, "goalsQueue", goals.merged): three queues.
/// - setShortcuts({ items }) sets the Home Screen quick actions (src/shortcuts.js; ZadVoice.swift ZadQuickActions).
/// - clear(): Reset all data (src/reset.js): removes the snapshot, the one-tap queue, the reminder map and the quick
///   actions, then redraws (the widgets and Siri then say "Open Zad …" until set-up is done again).
/// - Event "pendingChanged": a Siri log was queued while the app runs (ZadVoice.swift VoiceLog), so it merges at once.
/// Registered by ZadBridgeViewController (it is a local plugin, not an npm package).
@objc(ZadWidgetsPlugin)
public class ZadWidgetsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ZadWidgetsPlugin"
    public let jsName = "ZadWidgets"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setSnapshot", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setReminders", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reload", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getSnapshot", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getPending", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearPending", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setShortcuts", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise)
    ]

    /// Must match ZadWidget/WidgetModel.swift and the App Group entitlement of both targets.
    static let appGroup = "group.com.zad.app"
    static let key = "snapshot"

    /// The shared store. Without the App Group entitlement (no paid developer account yet) this falls back
    /// to the app's own defaults: writes still succeed, the widget just can't see them.
    private var store: UserDefaults {
        UserDefaults(suiteName: ZadWidgetsPlugin.appGroup) ?? .standard
    }

    private static func reloadWidgets() {
        WidgetCenter.shared.reloadAllTimelines()
        if #available(iOS 18.0, *) {
            ControlCenter.shared.reloadAllControls()
        }
    }

    private var observers: [NSObjectProtocol] = []

    override public func load() {
        let centre = NotificationCenter.default
        // A Siri log queued while the app runs: the web app merges it now (src/widget-bridge.js)
        observers.append(centre.addObserver(forName: .zadPendingChanged, object: nil, queue: .main) { [weak self] _ in
            self?.notifyListeners("pendingChanged", data: [:])
        })
        // The quick actions' "Log ʿAsr" is worked out again whenever Zad leaves the screen (iOS has no timer for it)
        for name in [UIApplication.willResignActiveNotification, UIApplication.didEnterBackgroundNotification] {
            observers.append(centre.addObserver(forName: name, object: nil, queue: .main) { _ in ZadQuickActions.apply() })
        }
    }

    deinit {
        observers.forEach { NotificationCenter.default.removeObserver($0) }
    }

    /// The Home Screen quick actions: [{ id, short, long, sub?, url, icon }] (src/shortcuts.js shortcutItems).
    @objc func setShortcuts(_ call: CAPPluginCall) {
        let items = (call.getArray("items") ?? []).compactMap { $0 as? [String: Any] }
        DispatchQueue.main.async {
            ZadQuickActions.set(items)
            call.resolve()
        }
    }

    @objc func setSnapshot(_ call: CAPPluginCall) {
        guard let json = call.getString("json"), !json.isEmpty else {
            call.reject("json is required")
            return
        }
        // The tasbīh queue entries this snapshot already counts (snapshot.tasbih.merged, src/tasbih-widget.js) leave
        // the queue as the snapshot is stored, under the queue lock, so the widget never counts one twice
        // (and the goals queue entries its goals.merged lists, src/goals-widget.js, the same way)
        let merged = PendingQueue.mergedTasbihIds(json), glMerged = PendingQueue.mergedGoalsIds(json)
        let store = self.store
        PendingQueue.withLock { () -> Void in
            store.set(json, forKey: ZadWidgetsPlugin.key)
            if !merged.isEmpty {
                PendingQueue.writeTasbih(PendingQueue.rawTasbih(store).filter { o in
                    guard let id = o["id"] as? String else { return false }
                    return !merged.contains(id)
                }, store)
            }
            if !glMerged.isEmpty {
                PendingQueue.writeGoals(PendingQueue.rawGoals(store).filter { o in
                    guard let id = o["id"] as? String else { return false }
                    return !glMerged.contains(id)
                }, store)
            }
        }
        ZadWidgetsPlugin.reloadWidgets()
        call.resolve()
    }

    /// Which reminder ids belong to which prayer (src/notify.js reminderMap), so a one-tap log in the widget
    /// extension can cancel them at once (ZadActions.cancelReminders). Stored as the JSON string it arrives as, under
    /// the queue's lock, which cancelReminders' read-modify-write of the map takes too (so it can't write back an older
    /// map over this one).
    @objc func setReminders(_ call: CAPPluginCall) {
        guard let json = call.getString("json") else {
            call.reject("json is required")
            return
        }
        let store = self.store
        PendingQueue.withLock { () -> Void in store.set(json, forKey: "reminders") }
        call.resolve()
    }

    @objc func reload(_ call: CAPPluginCall) {
        ZadWidgetsPlugin.reloadWidgets()
        call.resolve()
    }

    @objc func getSnapshot(_ call: CAPPluginCall) {
        if let json = store.string(forKey: ZadWidgetsPlugin.key) {
            call.resolve(["json": json])
        } else {
            call.resolve([:])
        }
    }

    /// { logs: [{ id, date, prayer, status, at, src, chip?, on? }], tasbih: [...] }, oldest first (chip and on: a
    /// sunnah chip tap, status "sunnah"). Entries that aren't well formed are left out. tasbih: the tasbīh +1 / Undo / ⇄
    /// queue ("tasbihQueue": { id, kind: "tb" | "tbsel", def, unit?, delta?, day?, step?, at, src }), merged by
    /// src/tasbih-widget.js applyTasbihQueue. goals: the Goals widget's +1 / ✓ queue ("goalsQueue": { id, kind: "goal",
    /// goal, op, delta, day, at, src }), merged by src/goals-widget.js applyGoalsQueue.
    @objc func getPending(_ call: CAPPluginCall) {
        let store = self.store
        let (entries, tbEntries, glEntries) = PendingQueue.withLock { (PendingQueue.raw(store), PendingQueue.rawTasbih(store), PendingQueue.rawGoals(store)) }
        let goals: [JSObject] = glEntries.compactMap { o -> JSObject? in
            guard let id = o["id"] as? String, let kind = o["kind"] as? String, let goal = o["goal"] as? String,
                  let op = o["op"] as? String, let day = o["day"] as? String else { return nil }
            var out = JSObject()
            out["id"] = id
            out["kind"] = kind
            out["goal"] = goal
            out["op"] = op
            out["day"] = day
            out["delta"] = (o["delta"] as? NSNumber)?.intValue ?? 1
            out["at"] = (o["at"] as? NSNumber)?.doubleValue ?? 0
            out["src"] = (o["src"] as? String) ?? "widget"
            return out
        }
        let tasbih: [JSObject] = tbEntries.compactMap { o -> JSObject? in
            guard let id = o["id"] as? String, let kind = o["kind"] as? String, let def = o["def"] as? String else { return nil }
            var out = JSObject()
            out["id"] = id
            out["kind"] = kind
            out["def"] = def
            if let unit = o["unit"] as? String { out["unit"] = unit }
            if let delta = o["delta"] as? NSNumber { out["delta"] = delta.intValue }
            if let day = o["day"] as? String { out["day"] = day }
            if let step = o["step"] as? NSNumber { out["step"] = step.intValue } // null: left out
            out["at"] = (o["at"] as? NSNumber)?.doubleValue ?? 0
            out["src"] = (o["src"] as? String) ?? "widget"
            return out
        }
        let logs: [JSObject] = entries.compactMap { o -> JSObject? in
            guard let id = o["id"] as? String, let date = o["date"] as? String,
                  let prayer = o["prayer"] as? String, let status = o["status"] as? String else { return nil }
            var out = JSObject()
            out["id"] = id
            out["date"] = date
            out["prayer"] = prayer
            out["status"] = status
            out["at"] = (o["at"] as? NSNumber)?.doubleValue ?? 0
            out["src"] = (o["src"] as? String) ?? "widget"
            // A sunnah chip tap (src/pending.js validEntry needs both; without them the app refuses and clears it)
            if let chip = o["chip"] as? String { out["chip"] = chip }
            if let on = o["on"] as? NSNumber { out["on"] = on.boolValue }
            return out
        }
        call.resolve(["logs": logs, "tasbih": tasbih, "goals": goals])
    }

    /// Reset all data: everything the widgets, the Control, Siri and the quick actions read from the old record.
    @objc func clear(_ call: CAPPluginCall) {
        let store = self.store
        PendingQueue.withLock { () -> Void in
            PendingQueue.write([], store)
            PendingQueue.writeTasbih([], store)
            PendingQueue.writeGoals([], store)
            store.removeObject(forKey: ZadWidgetsPlugin.key)
            store.removeObject(forKey: "reminders") // under the lock, as setReminders and cancelReminders
        }
        DispatchQueue.main.async {
            ZadQuickActions.set([]) // stores the empty list and sets no quick actions
            ZadWidgetsPlugin.reloadWidgets()
            call.resolve()
        }
    }

    /// Removes the queued logs with these ids (the ones the app has merged) from the three queues (the prayer logs, the
    /// tasbīh entries and the goals' +1 / ✓), then redraws the widgets.
    @objc func clearPending(_ call: CAPPluginCall) {
        let ids = Set(call.getArray("ids", String.self) ?? [])
        if !ids.isEmpty {
            let store = self.store
            PendingQueue.withLock { () -> Void in
                let kept = PendingQueue.raw(store).filter { o in
                    guard let id = o["id"] as? String else { return false } // drop malformed entries too
                    return !ids.contains(id)
                }
                PendingQueue.write(kept, store)
                PendingQueue.writeTasbih(PendingQueue.rawTasbih(store).filter { o in
                    guard let id = o["id"] as? String else { return false }
                    return !ids.contains(id)
                }, store)
                PendingQueue.writeGoals(PendingQueue.rawGoals(store).filter { o in
                    guard let id = o["id"] as? String else { return false }
                    return !ids.contains(id)
                }, store)
            }
        }
        ZadWidgetsPlugin.reloadWidgets()
        call.resolve()
    }
}

/// The pending-log queue, app side. The widget extension has the same code (PendingStore in
/// ZadWidget/WidgetModel.swift); keep the key, the format and the lock file in step.
/// Format: App Group UserDefaults, key "pendingLogs", a UTF-8 JSON array string of
/// {"id","date","prayer","status","at","src"}, plus "chip" and "on" for a sunnah chip tap (status "sunnah").
enum PendingQueue {
    static let key = "pendingLogs"
    static let lockName = "pendingLogs.lock"

    /// flock() on a file in the App Group container, shared with the widget extension, so a widget tap and
    /// a clear can't overwrite each other. Without the App Group there is nothing to share, so no lock.
    static func withLock<T>(_ body: () -> T) -> T {
        guard let dir = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: ZadWidgetsPlugin.appGroup) else {
            return body()
        }
        let fd = open(dir.appendingPathComponent(lockName).path, O_CREAT | O_RDWR, 0o644)
        guard fd >= 0 else { return body() }
        defer { close(fd) }
        flock(fd, LOCK_EX)
        defer { flock(fd, LOCK_UN) }
        return body()
    }

    static func raw(_ store: UserDefaults) -> [[String: Any]] {
        var data: Data?
        if let s = store.string(forKey: key) { data = s.data(using: .utf8) } else { data = store.data(forKey: key) }
        guard let bytes = data,
              let arr = (try? JSONSerialization.jsonObject(with: bytes)) as? [Any] else { return [] }
        return arr.compactMap { $0 as? [String: Any] }
    }

    static func write(_ entries: [[String: Any]], _ store: UserDefaults) {
        write(entries, store, key)
    }

    private static func read(_ store: UserDefaults, _ key: String) -> [[String: Any]] {
        var data: Data?
        if let s = store.string(forKey: key) { data = s.data(using: .utf8) } else { data = store.data(forKey: key) }
        guard let bytes = data,
              let arr = (try? JSONSerialization.jsonObject(with: bytes)) as? [Any] else { return [] }
        return arr.compactMap { $0 as? [String: Any] }
    }

    private static func write(_ entries: [[String: Any]], _ store: UserDefaults, _ key: String) {
        if entries.isEmpty {
            store.removeObject(forKey: key)
            return
        }
        guard let data = try? JSONSerialization.data(withJSONObject: entries),
              let s = String(data: data, encoding: .utf8) else { return }
        store.set(s, forKey: key)
    }

    /// The tasbīh queue (ZadWidget/TasbihModel.swift TasbihQueue, widget side): App Group UserDefaults "tasbihQueue", a
    /// JSON array string of { id, kind: "tb" | "tbsel", def, unit?, delta?, day?, step?, at, src }, under the same lock.
    static let tasbihKey = "tasbihQueue"
    static func rawTasbih(_ store: UserDefaults) -> [[String: Any]] { read(store, tasbihKey) }
    static func writeTasbih(_ entries: [[String: Any]], _ store: UserDefaults) { write(entries, store, tasbihKey) }

    /// The goals queue (ZadWidget/GoalsWidget.swift GoalsQueue, widget side): App Group UserDefaults "goalsQueue", a JSON
    /// array string of { id, kind: "goal", goal, op, delta, day, at, src }, under the same lock.
    static let goalsKey = "goalsQueue"
    static func rawGoals(_ store: UserDefaults) -> [[String: Any]] { read(store, goalsKey) }
    static func writeGoals(_ entries: [[String: Any]], _ store: UserDefaults) { write(entries, store, goalsKey) }

    /// snapshot.goals.merged: the goals queue ids the snapshot already counts (empty when none or unreadable).
    static func mergedGoalsIds(_ json: String) -> Set<String> {
        guard let data = json.data(using: .utf8),
              let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let gs = o["goals"] as? [String: Any],
              let ids = gs["merged"] as? [Any] else { return [] }
        return Set(ids.compactMap { $0 as? String })
    }

    /// snapshot.tasbih.merged: the tasbīh queue ids the snapshot already counts (empty when none or unreadable).
    static func mergedTasbihIds(_ json: String) -> Set<String> {
        guard let data = json.data(using: .utf8),
              let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let tb = o["tasbih"] as? [String: Any],
              let ids = tb["merged"] as? [Any] else { return [] }
        return Set(ids.compactMap { $0 as? String })
    }
}

/// "Snooze 10 min" on the prayer reminders, without opening the app (src/notify.js SNOOZE has the rules). The length
/// (5, 10, 15, 20 or 30 min) is chosen in the app's Settings; each reminder carries the one it was made with
/// (cap_extra.snooze.ms) and a category titled with it ("zad-prayer-m-s15" says "Snooze 15 min"; every length's
/// categories are registered at once), so a reminder made before a change of length still does what its button says,
/// and so does its snoozed copy, which keeps both.
///
/// The button is a background UNNotificationAction (notify.js actionTypes, foreground: false). For it iOS runs the app
/// in the background without connecting a scene, so Capacitor's bridge, and the NotificationRouter it makes the
/// notification centre's delegate, may not exist. So ZadSnooze is the delegate from launch (AppDelegate calls
/// install()): it handles "snooze" and the log buttons itself and passes everything else (taps) on to Capacitor's
/// router. The log buttons (In congregation, On time; on the before-it-ends reminder On time alone) are background
/// actions too since 31 Dec 2026, so they no longer open the app: ZadNotificationLog queues the log for the app to
/// merge and takes away the prayer's other reminders. The router makes itself the delegate when the bridge loads;
/// ZadSnooze takes over again, keeping the router to pass things on to, whenever the app becomes active. A response
/// that arrives before there is a router is held until there is one.
///
/// A snooze re-posts the same content (title, body, buttons: On time stays on a before-it-ends one; once no further
/// snooze fits, the category without Snooze, snooze.alt; the plugin's userInfo) under the prayer's snooze id
/// ("6004"…: one per prayer and day, so another snooze replaces it). The plugin's getPending() lists it with its
/// extra, so the app's reschedule keeps it while the prayer is open; the reminder map cancels it on a one-tap log
/// (ZadActions.cancelReminders).
final class ZadSnooze: NSObject, UNUserNotificationCenterDelegate {
    static let shared = ZadSnooze()
    static let actionId = "snooze"
    private weak var forward: UNUserNotificationCenterDelegate?
    private var held: [(UNNotificationResponse, () -> Void)] = []
    private var observer: NSObjectProtocol?

    /// From application(_:didFinishLaunchingWithOptions:), so a snooze that launched the app in the background is caught.
    static func install() {
        UNUserNotificationCenter.current().delegate = shared
        if shared.observer == nil {
            shared.observer = NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification,
                                                                     object: nil, queue: .main) { _ in shared.takeOver() }
        }
    }

    private func takeOver() {
        let centre = UNUserNotificationCenter.current()
        if let current = centre.delegate, current !== self { forward = current }
        centre.delegate = self
        guard let f = forward, !held.isEmpty else { return }
        let waiting = held
        held = []
        for (response, done) in waiting {
            if f.userNotificationCenter?(centre, didReceive: response, withCompletionHandler: done) == nil { done() }
        }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        if let f = forward, f.userNotificationCenter?(center, willPresent: notification, withCompletionHandler: completionHandler) != nil { return }
        completionHandler([.banner, .list, .sound])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        if response.actionIdentifier == ZadSnooze.actionId {
            ZadSnooze.snooze(response.notification.request, completion: completionHandler)
            return
        }
        if ZadNotificationLog.statuses.contains(response.actionIdentifier) {
            ZadNotificationLog.log(response.notification.request, status: response.actionIdentifier, completion: completionHandler)
            return
        }
        DispatchQueue.main.async {
            if let f = self.forward {
                if f.userNotificationCenter?(center, didReceive: response, withCompletionHandler: completionHandler) == nil { completionHandler() }
            } else {
                self.held.append((response, completionHandler))
            }
        }
    }

    /// Re-post `request` at the earlier of now + its snooze length (ms, the one it was made with; 10 min if missing) and
    /// 5 min before its prayer's window ends (cap_extra.snooze: { id, end, ms, margin, alt, title }); with under a minute
    /// left for that, only put it away.
    static func snooze(_ request: UNNotificationRequest, now: Date = Date(), completion: @escaping () -> Void) {
        let centre = UNUserNotificationCenter.current()
        centre.removeDeliveredNotifications(withIdentifiers: [request.identifier])
        guard let content = request.content.mutableCopy() as? UNMutableNotificationContent,
              let extra = content.userInfo["cap_extra"] as? [String: Any],
              let snz = extra["snooze"] as? [String: Any],
              let date = extra["date"] as? String,
              let prayer = extra["p"] as? String,
              let sid = (snz["id"] as? NSNumber)?.intValue, (6000...6999).contains(sid),
              let end = (snz["end"] as? NSNumber)?.doubleValue,
              stillOpen(date: date, prayer: prayer, id: sid) else {
            completion()
            return
        }
        let ms = (snz["ms"] as? NSNumber)?.doubleValue ?? 600_000
        let margin = (snz["margin"] as? NSNumber)?.doubleValue ?? 300_000
        let nowMs = now.timeIntervalSince1970 * 1000
        let at = min(nowMs + ms, end - margin) // never past the window
        guard at - nowMs >= min(60_000, ms) else {
            completion()
            return
        }
        if let title = snz["title"] as? String, !title.isEmpty {
            content.title = title.replacingOccurrences(of: "{m}", with: String(Int(((end - at) / 60_000).rounded())))
        }
        if at + ms > end - margin {
            // No room for another snooze: the buttons without it (alt), or none
            content.categoryIdentifier = (snz["alt"] as? String) ?? ""
        }
        var info = content.userInfo
        info["cap_schedule"] = ["at": Date(timeIntervalSince1970: at / 1000)]
        content.userInfo = info
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1, (at - nowMs) / 1000), repeats: false)
        centre.add(UNNotificationRequest(identifier: "\(sid)", content: content, trigger: trigger)) { _ in
            completion()
        }
    }

    /// Whether the prayer is still waiting for a log as far as the phone knows: the app's last reschedule listed this
    /// snooze id under it in the reminder map (src/notify.js reminderMap). No map yet: assume so.
    static func stillOpen(date: String, prayer: String, id: Int) -> Bool {
        let store = UserDefaults(suiteName: ZadWidgetsPlugin.appGroup) ?? .standard
        guard let s = store.string(forKey: "reminders"), let data = s.data(using: .utf8),
              let map = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return true }
        guard let ids = map["\(date)|\(prayer)"] as? [Any] else { return false }
        return ids.contains { ($0 as? NSNumber)?.intValue == id }
    }
}

/// A reminder's In congregation / On time, tapped (a background action: the app isn't opened; src/notify.js
/// actionTypes). iOS gives a background action a few seconds, so this only:
/// - puts the tapped reminder away;
/// - queues the log (src "notif") in the App Group queue the widgets use, under the id the app gives a button log
///   (src/notify.js actionEntry: the same tap can never apply twice), when it is one the app would take: a known
///   prayer, a day no more than two days back and not in the future (its prayer has begun: the reminder only fires
///   once it has; the app checks again when it merges, src/pending.js);
/// - takes away every other reminder of that prayer, showing or still to come: the prayer-time and before-it-ends
///   ones and the snoozed copy (ZadActions.cancelReminders);
/// - redraws the widgets and the Control, and, when Zad is running, has it merge at once (.zadPendingChanged).
/// The app merges the queue when it next opens (src/pending.js mergePendingLogs).
enum ZadNotificationLog {
    static let statuses: Set<String> = ["congregation", "ontime"]
    /// src/notify.js ACTION_MAX_DAYS
    static let maxDays = 2

    static func log(_ request: UNNotificationRequest, status: String, now: Date = Date(), completion: @escaping () -> Void) {
        let centre = UNUserNotificationCenter.current()
        centre.removeDeliveredNotifications(withIdentifiers: [request.identifier])
        guard statuses.contains(status),
              let extra = request.content.userInfo["cap_extra"] as? [String: Any],
              let date = extra["date"] as? String,
              let prayer = extra["p"] as? String,
              WidgetModel.prayers.contains(prayer),
              date.range(of: "^\\d{4}-\\d{2}-\\d{2}$", options: .regularExpression) != nil,
              recent(date, now: now) else {
            completion()
            return
        }
        let id = "notif:\(Int(request.identifier) ?? 0):\(date):\(prayer):\(status)"
        let at = (now.timeIntervalSince1970 * 1000).rounded()
        PendingStore.append { pending -> PendingLog? in
            if pending.contains(where: { $0.id == id }) { return nil }
            return PendingLog(id: id, date: date, prayer: prayer, status: status, at: at, src: "notif")
        }
        ZadActions.cancelReminders(date: date, prayer: prayer) {
            NotificationCenter.default.post(name: .zadPendingChanged, object: nil)
            ZadQuickActions.apply()
            ZadActions.reloadAll()
            completion()
        }
    }

    /// Whether `date` ("YYYY-MM-DD", the phone's calendar) is today or one of the `maxDays` days before it.
    static func recent(_ date: String, now: Date) -> Bool {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone.current
        f.dateFormat = "yyyy-MM-dd"
        guard let earliest = Calendar.current.date(byAdding: .day, value: -maxDays, to: now) else { return false }
        return date <= f.string(from: now) && date >= f.string(from: earliest)
    }
}
