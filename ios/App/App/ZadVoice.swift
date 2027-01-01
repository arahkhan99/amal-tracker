import Foundation
import UIKit
import AppIntents
import Capacitor

// Quick access (Dec 2026): Siri voice logging and the Home Screen quick actions (long-press the app icon).
// Compiled into the app target with ../ZadWidget/WidgetModel.swift and ../ZadWidget/ZadActions.swift, so it reads the
// widget snapshot, writes the same App Group queue under the same lock and follows the widgets' rules
// (scripts/ios/add-widget-target.rb adds these three files to the App target).

extension Notification.Name {
    /// A Siri log was queued while the app's process is running: ZadWidgetsPlugin tells the web app to merge at once.
    static let zadPendingChanged = Notification.Name("ZadPendingChanged")
}

// MARK: - Voice logging (port of src/voice.js voiceDecision; tests/shortcuts-voice.test.js is the specification)

enum VoiceLog {
    struct Decision {
        let ok: Bool
        let date: String
        let prayer: String
        let status: String // congregation | ontime (when ok)
        let message: String // what Siri says and shows: "Fajr logged, on time."
    }

    static let defaults: [String: String] = [
        "voiceLogged": "{p} logged, {t}.", "voiceOnTime": "on time", "voiceCongregation": "in congregation",
        "voiceAlready": "{p} is already logged.", "voiceNotYet": "{p} hasn’t begun yet. It begins at {t}.",
        "voiceEnded": "{p}’s time has ended. Open Zad to log it.",
        "voiceNone": "There’s nothing to log right now. {p} begins at {t}.",
        "voiceStale": "Open Zad once so it can bring its prayer times up to date.",
    ]

    /// What a voice log of `prayer` ("Fajr" … "Isha", or nil for the prayer whose time is in now) would do at `now`,
    /// from the snapshot with the unmerged queue laid over. Nothing is written here.
    /// - Only the prayer whose time is in now, as the widget; ʿIshāʾ before today's Fajr is last night's. A named prayer
    ///   whose time has ended: "Fajr’s time has ended. Open Zad to log it."; one not begun: "… hasn’t begun yet …".
    /// - Never on an excused day; never over a log (in the app or still queued). Siri answers on a locked phone, so an
    ///   excused day is never named: where another day would log, the reply is the "nothing open" one ("There’s
    ///   nothing to log right now. Maghrib begins at …"); otherwise what any other day would say (privacy audit, C1).
    /// - Sisters (snapshot gender "f") log On time only.
    static func decide(_ snap: Snapshot?, pending: [PendingLog], prayer: String?, congregation: Bool, now: Date) -> Decision {
        let labels = defaults.merging(snap?.labels ?? [:]) { _, new in new }
        func lab(_ k: String) -> String { labels[k] ?? defaults[k] ?? "" }
        func fill(_ k: String, _ p: String, _ t: String) -> String {
            lab(k).replacingOccurrences(of: "{p}", with: p).replacingOccurrences(of: "{t}", with: t)
        }
        func refuse(_ msg: String, _ date: String = "", _ p: String = "") -> Decision {
            Decision(ok: false, date: date, prayer: p, status: "", message: msg)
        }
        let prayers = WidgetModel.prayers
        guard let snap = snap, snap.v >= 1,
              let i = snap.days.firstIndex(where: { $0.date == WidgetModel.dayKey(now) }) else { return refuse(lab("voiceStale")) }
        let today = snap.days[i]
        let yesterday = i > 0 ? snap.days[i - 1] : nil
        let tomorrow = i + 1 < snap.days.count ? snap.days[i + 1] : nil
        let nowMs = now.timeIntervalSince1970 * 1000
        func t(_ d: Snapshot.Day, _ p: String) -> Double { d.times[p] ?? 0 }
        func date(_ ms: Double) -> Date { Date(timeIntervalSince1970: ms / 1000) }
        func name(_ d: Snapshot.Day, _ p: String) -> String { d.names[p] ?? p }

        // The prayer whose time is in now (times.currentWindow, as WidgetModel.build)
        var cur: (day: Snapshot.Day, p: String)?
        if nowMs < t(today, "Fajr") {
            if let y = yesterday { cur = (y, "Isha") }
        } else {
            for k in stride(from: prayers.count - 1, through: 0, by: -1) {
                let q = prayers[k]
                if nowMs < t(today, q) { continue }
                let end: Double?
                switch q {
                case "Fajr": end = t(today, "Sunrise")
                case "Isha": end = tomorrow.map { t($0, "Fajr") }
                default: end = t(today, prayers[k + 1])
                }
                if let end = end, nowMs < end { cur = (today, q) }
                break
            }
        }

        // "There’s nothing to log right now. Zuhr begins at …": nothing open, and (word for word) an excused day
        func nothingOpen() -> Decision {
            if let np = prayers.first(where: { t(today, $0) > nowMs }) {
                return refuse(fill("voiceNone", name(today, np), WidgetModel.fmtTime(date(t(today, np)))))
            }
            if let tm = tomorrow {
                return refuse(fill("voiceNone", name(tm, "Fajr"), WidgetModel.fmtTime(date(t(tm, "Fajr")))))
            }
            return refuse(lab("voiceStale"))
        }

        let day: Snapshot.Day
        let p: String
        if let named = prayer, prayers.contains(named) {
            p = named
            if p == "Isha" && nowMs < t(today, "Fajr") {
                guard let y = yesterday else { return refuse(lab("voiceStale")) }
                day = y
            } else {
                day = today
            }
        } else {
            guard let c = cur else { return nothingOpen() }
            day = c.day
            p = c.p
        }

        let n = name(day, p)
        let start = t(day, p)
        guard start > 0 else { return refuse(lab("voiceStale")) }
        if nowMs < start { return refuse(fill("voiceNotYet", n, WidgetModel.fmtTime(date(start))), day.date, p) }
        let recorded: String? = day.status?[p] ?? nil
        let excused = day.excused == true
        // Logged in the app, or queued from a widget / Siri and not undone (a sunnah tick is not a log of the fard).
        // An excused day's own "excused" (the app reports it for every prayer) isn't a log; a remembrance tap neither.
        let latest = pending.filter { $0.date == day.date && $0.prayer == p && $0.status != "sunnah" }
            .max(by: { $0.at < $1.at })
        let queued = latest.map { $0.status != "undo" && $0.status != "remember" } ?? false
        let logged = (recorded != nil && !(excused && recorded == "excused")) || queued
        // Only the prayer whose time is in now, as the widget: one whose time has ended is left to the app
        let open = cur.map { $0.p == p && $0.day.date == day.date } ?? false
        if !open && !logged { return refuse(fill("voiceEnded", n, ""), day.date, p) }
        if logged { return refuse(fill("voiceAlready", n, ""), day.date, p) }
        // Never logged on an excused day, and never named: the same words as when nothing is open
        if excused { return nothingOpen() }

        // Jumuʿah (Zuhr shown as Jumuʿah that day) is logged in congregation, as the one tap in the app
        let jumuah = p == "Dhuhr" && day.jumuah == true
        let status = jumuah || (congregation && snap.gender != "f") ? "congregation" : "ontime"
        let how = lab(status == "congregation" ? "voiceCongregation" : "voiceOnTime")
        return Decision(ok: true, date: day.date, prayer: p, status: status, message: fill("voiceLogged", n, how))
    }

    /// Decide and, when allowed, queue the log (src "siri") under the queue's lock, exactly as a widget tap does:
    /// then that prayer's reminders are cancelled, the widgets and the quick actions redrawn, and the app (when its
    /// process is running) told to merge. Returns what to say.
    static func run(prayer: String?, congregation: Bool, now: Date = Date()) -> String {
        let snap = SnapshotStore.load()
        var decision = Decision(ok: false, date: "", prayer: "", status: "", message: "")
        let added = PendingStore.append { pending -> PendingLog? in
            decision = decide(snap, pending: pending, prayer: prayer, congregation: congregation, now: now)
            guard decision.ok else { return nil }
            return PendingLog(date: decision.date, prayer: decision.prayer, status: decision.status,
                              at: (now.timeIntervalSince1970 * 1000).rounded(), src: "siri")
        }
        if added != nil {
            ZadActions.cancelReminders(date: decision.date, prayer: decision.prayer)
            DispatchQueue.main.async {
                NotificationCenter.default.post(name: .zadPendingChanged, object: nil)
                ZadQuickActions.apply()
            }
        }
        ZadActions.reloadAll()
        return decision.message
    }
}

// MARK: - Siri and the Shortcuts app (iOS 17+: AppEnum synonyms need it, as the widgets' own intents do)

@available(iOS 17.0, *)
enum ZadPrayer: String, AppEnum {
    case fajr = "Fajr", dhuhr = "Dhuhr", asr = "Asr", maghrib = "Maghrib", isha = "Isha"

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Prayer"
    // Titles as Zad writes them; the synonyms are what people say (Siri matches either)
    static let caseDisplayRepresentations: [ZadPrayer: DisplayRepresentation] = [
        .fajr: DisplayRepresentation(title: "Fajr", synonyms: ["Fajar", "Fajer", "Subh"]),
        .dhuhr: DisplayRepresentation(title: "Zuhr", synonyms: ["Dhuhr", "Zohr", "Zuhur", "Duhr", "Jumuah", "Jummah"]),
        .asr: DisplayRepresentation(title: "ʿAsr", synonyms: ["Asr", "Asar", "Aser"]),
        .maghrib: DisplayRepresentation(title: "Maghrib", synonyms: ["Magrib", "Maghreb"]),
        .isha: DisplayRepresentation(title: "ʿIshāʾ", synonyms: ["Isha", "Esha", "Ishaa"]),
    ]
}

/// "Log Fajr in Zad": logs that prayer On time without opening Zad.
@available(iOS 17.0, *)
struct LogPrayerVoiceIntent: AppIntent {
    static let title: LocalizedStringResource = "Log a prayer on time"
    static let description = IntentDescription("Logs a prayer in Zad as prayed on time, without opening the app.")
    static let openAppWhenRun: Bool = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

    @Parameter(title: "Prayer") var prayer: ZadPrayer

    init() {}
    init(prayer: ZadPrayer) { self.prayer = prayer }

    static var parameterSummary: some ParameterSummary { Summary("Log \(\.$prayer) on time") }

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let message = VoiceLog.run(prayer: prayer.rawValue, congregation: false)
        return .result(dialog: IntentDialog(stringLiteral: message))
    }
}

/// "Log ʿAsr in congregation in Zad" (sisters: On time).
@available(iOS 17.0, *)
struct LogPrayerCongregationVoiceIntent: AppIntent {
    static let title: LocalizedStringResource = "Log a prayer in congregation"
    static let description = IntentDescription("Logs a prayer in Zad as prayed in congregation, without opening the app.")
    static let openAppWhenRun: Bool = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

    @Parameter(title: "Prayer") var prayer: ZadPrayer

    init() {}
    init(prayer: ZadPrayer) { self.prayer = prayer }

    static var parameterSummary: some ParameterSummary { Summary("Log \(\.$prayer) in congregation") }

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let message = VoiceLog.run(prayer: prayer.rawValue, congregation: true)
        return .result(dialog: IntentDialog(stringLiteral: message))
    }
}

/// "Log my prayer in Zad": the prayer whose time is in now, On time.
@available(iOS 17.0, *)
struct LogCurrentPrayerVoiceIntent: AppIntent {
    static let title: LocalizedStringResource = "Log the current prayer"
    static let description = IntentDescription("Logs the prayer whose time is in now as prayed on time, without opening Zad.")
    static let openAppWhenRun: Bool = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

    init() {}

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let message = VoiceLog.run(prayer: nil, congregation: false)
        return .result(dialog: IntentDialog(stringLiteral: message))
    }
}

/// "Log my prayer in congregation in Zad".
@available(iOS 17.0, *)
struct LogCurrentPrayerCongregationVoiceIntent: AppIntent {
    static let title: LocalizedStringResource = "Log the current prayer in congregation"
    static let description = IntentDescription("Logs the prayer whose time is in now as prayed in congregation, without opening Zad.")
    static let openAppWhenRun: Bool = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

    init() {}

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let message = VoiceLog.run(prayer: nil, congregation: true)
        return .result(dialog: IntentDialog(stringLiteral: message))
    }
}

/// The phrases Siri knows without any set-up (each must name the app).
@available(iOS 17.0, *)
struct ZadAppShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: LogPrayerVoiceIntent(), phrases: [
            "Log \(\.$prayer) in \(.applicationName)",
            "Log \(\.$prayer) on time in \(.applicationName)",
            "I prayed \(\.$prayer) in \(.applicationName)",
            "\(.applicationName) log \(\.$prayer)",
        ], shortTitle: "Log a prayer", systemImageName: "checkmark.circle")
        AppShortcut(intent: LogPrayerCongregationVoiceIntent(), phrases: [
            "Log \(\.$prayer) in congregation in \(.applicationName)",
            "Log \(\.$prayer) with the congregation in \(.applicationName)",
            "I prayed \(\.$prayer) in congregation in \(.applicationName)",
        ], shortTitle: "Log in congregation", systemImageName: "person.3")
        AppShortcut(intent: LogCurrentPrayerVoiceIntent(), phrases: [
            "Log my prayer in \(.applicationName)",
            "Log the current prayer in \(.applicationName)",
            "Log my salah in \(.applicationName)",
            "\(.applicationName) log my prayer",
        ], shortTitle: "Log my prayer", systemImageName: "checkmark.circle.fill")
        AppShortcut(intent: LogCurrentPrayerCongregationVoiceIntent(), phrases: [
            "Log my prayer in congregation in \(.applicationName)",
            "Log my salah in congregation in \(.applicationName)",
        ], shortTitle: "Log my prayer in congregation", systemImageName: "person.3.fill")
    }
}

// MARK: - Home Screen quick actions (src/shortcuts.js is the reference)

/// The web app sends the list (ZadWidgets.setShortcuts → set); it is kept in the app's own UserDefaults and set as
/// UIApplication.shortcutItems. iOS gives an app no timer to change them while it is closed, so the first one
/// ("Log ʿAsr", or "Log a prayer") is worked out again from the widget snapshot whenever they are set and each time
/// Zad goes to the background (ZadWidgetsPlugin.load). A tap opens the item's zad:// link (SceneDelegate → open).
enum ZadQuickActions {
    static let storeKey = "zadQuickActions"
    static let typePrefix = "com.zad.app."

    /// Store the items from the web app ([{ id, short, long, sub?, url, icon }]) and apply them.
    static func set(_ items: [[String: Any]]) {
        let clean: [[String: String]] = items.compactMap { o in
            guard let id = o["id"] as? String, let url = o["url"] as? String, url.hasPrefix("zad://") else { return nil }
            var e = ["id": id, "url": url, "long": (o["long"] as? String) ?? (o["short"] as? String) ?? id]
            if let sub = o["sub"] as? String, !sub.isEmpty { e["sub"] = sub }
            if let icon = o["icon"] as? String { e["icon"] = icon }
            return e
        }
        if let data = try? JSONSerialization.data(withJSONObject: clean) { UserDefaults.standard.set(data, forKey: storeKey) }
        apply()
    }

    /// Set the stored items as the Home Screen quick actions, the first one worked out for `now`. Main thread.
    static func apply(now: Date = Date()) {
        guard let data = UserDefaults.standard.data(forKey: storeKey),
              let items = (try? JSONSerialization.jsonObject(with: data)) as? [[String: String]] else { return }
        let model = WidgetModel.build(SnapshotStore.load(), pending: PendingStore.load(), now: now, respectTimesOnly: false)
        var out: [UIApplicationShortcutItem] = []
        for o in items.prefix(4) {
            guard let id = o["id"], var url = o["url"], var title = o["long"] else { continue }
            var sub = o["sub"]
            if id == "log", let m = model {
                if m.isNow && m.action == .buttons {
                    title = (m.labels["logTile"] ?? "Log {p}").replacingOccurrences(of: "{p}", with: m.focusName)
                    url = WidgetModel.logLink(m.focusP, m.focusDate).absoluteString
                } else {
                    title = m.labels["logAny"] ?? "Log a prayer"
                    url = WidgetModel.todayURL.absoluteString
                }
                sub = nil
            }
            out.append(UIApplicationShortcutItem(
                type: typePrefix + id, localizedTitle: title, localizedSubtitle: sub,
                icon: UIApplicationShortcutIcon(systemImageName: symbol(o["icon"] ?? id)),
                userInfo: ["url": url as NSString]))
        }
        UIApplication.shared.shortcutItems = out
    }

    private static func symbol(_ icon: String) -> String {
        switch icon {
        case "qibla": return "safari"
        case "read": return "book"
        case "makeups": return "clock.arrow.circlepath"
        default: return "checkmark.circle"
        }
    }

    /// Hand a quick action's link to Capacitor as an opened URL (src/widget-bridge.js handles it). On a cold start the
    /// web app isn't listening yet; it reads the same URL with App.getLaunchUrl (ApplicationDelegateProxy.lastURL).
    @discardableResult
    static func open(_ item: UIApplicationShortcutItem) -> Bool {
        guard item.type.hasPrefix(typePrefix), let s = item.userInfo?["url"] as? String, let url = URL(string: s) else { return false }
        return ApplicationDelegateProxy.shared.application(UIApplication.shared, open: url, options: [:])
    }
}
