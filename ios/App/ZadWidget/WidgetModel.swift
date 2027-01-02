import Foundation

/// The snapshot the app writes (src/widgets.js buildSnapshot, version 1). Times are epoch milliseconds.
/// Fields added for the one-tap widgets (all optional, so an older snapshot still decodes):
/// gender ("m" | "f" | null, null counts as "m"), excused (the day the snapshot was built; not read: each day's own
/// `excused` is, so a snapshot from yesterday doesn't mark today excused), showTimesOnly, lockDots (default false),
/// and per day `remember` (remembrance at prayer time already logged in the app). ongoingNow is Android only.
/// Sunnah chips (Dec 2026): sunnahOn, and per day `sunnahChips` { "Asr": [{ id, label, done?, witr?, nafl? }] }
/// (the chips Today shows for each fard; Witr is { id: "witr", witr: true } on ʿIshāʾ). A malformed chip list is
/// read as none, never failing the snapshot.
struct Snapshot: Decodable {
    struct Chip: Decodable {
        let id: String
        let label: String
        let done: Bool?
        let witr: Bool?
        let nafl: Bool?
    }
    /// days[].sunnahChips, read leniently: a list or a chip that doesn't decode is left out.
    struct ChipMap: Decodable {
        let byPrayer: [String: [Chip]]
        init(from decoder: Decoder) throws {
            let raw = (try? decoder.singleValueContainer().decode([String: LossyList].self)) ?? [:]
            byPrayer = raw.mapValues { $0.items }.filter { !$0.value.isEmpty }
        }
    }
    struct LossyList: Decodable {
        let items: [Chip]
        init(from decoder: Decoder) throws {
            items = ((try? decoder.singleValueContainer().decode([Lossy].self)) ?? []).compactMap { $0.value }
        }
    }
    /// One element that never fails to decode (nil when it isn't a chip), so the list still advances past it.
    struct Lossy: Decodable {
        let value: Chip?
        init(from decoder: Decoder) throws {
            let c = try? Chip(from: decoder)
            value = (c?.id.isEmpty == false && c?.label.isEmpty == false) ? c : nil
        }
    }
    /// days[].times (epoch ms by "Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha"), read leniently (A5, 1 Jan 2027):
    /// a time that is missing, null, not a number, not finite or not above 0 is left out, and a `times` that isn't an
    /// object reads as none. It never fails the snapshot's decode: a single null (a polar day's NaN, as older snapshots
    /// wrote it) used to make every widget, the Control and Siri say "Open Zad". src/widgets.js now leaves such times out.
    struct Times: Decodable {
        let byKey: [String: Double]
        init(from decoder: Decoder) throws {
            let raw = (try? decoder.singleValueContainer().decode([String: LossyDouble].self)) ?? [:]
            var out: [String: Double] = [:]
            for (k, v) in raw {
                if let x = v.value, x.isFinite, x > 0 { out[k] = x }
            }
            byKey = out
        }
        subscript(_ key: String) -> Double? { byKey[key] }
        var values: [Double] { Array(byKey.values) }
    }
    /// One number that never fails to decode (nil when it is null or not a number).
    struct LossyDouble: Decodable {
        let value: Double?
        init(from decoder: Decoder) throws {
            value = try? decoder.singleValueContainer().decode(Double.self)
        }
    }
    struct Day: Decodable {
        let date: String
        let hijri: String?
        let names: [String: String]
        /// Nil when `times` is missing or null (see Times; Day.time and Day.usable read it).
        let times: Times?
        let ishaBest: Double?
        let status: [String: String?]?
        let sunnah: [String: Bool?]?
        let excused: Bool?
        let remember: [String: Bool?]?
        let sunnahChips: ChipMap?
        /// Zuhr shows as Jumuʿah this day (Dec 2026; missing in an older snapshot: false). Its log buttons then read
        /// Jumuʿah and Prayed Zuhr (WidgetModel.buttons).
        let jumuah: Bool?
    }
    struct DeedItem: Decodable {
        let name: String
        let done: Bool
    }
    struct Deeds: Decodable {
        let date: String
        let done: Int
        let total: Int
        let items: [DeedItem]
    }
    let v: Int
    let generatedAt: Double?
    let date: String
    let days: [Day]
    let makeups: Int?
    let deeds: Deeds?
    let labels: [String: String]?
    let gender: String?
    let excused: Bool?
    let showTimesOnly: Bool?
    let lockDots: Bool?
    let sunnahOn: Bool?
    /// The phone's IANA time zone when the app built the snapshot ("Europe/London"; missing in an older one). Another
    /// zone now (the phone has travelled): the times are the old place's, so the model is nil ("Open Zad to update").
    /// tzOffset (minutes east of UTC) is in the snapshot too; the widgets don't read it.
    let tz: String?
}

extension Snapshot.Day {
    /// A prayer's (or "Sunrise"'s) time in epoch ms; nil when the snapshot has none usable (Snapshot.Times).
    func time(_ p: String) -> Double? { times?[p] }
    /// All six times are there (the JS <-> native contract): only then can the day be used. An unusable today makes
    /// the model nil (stale); an unusable yesterday or tomorrow is treated as absent (WidgetModel.around).
    var usable: Bool { ["Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha"].allSatisfy { time($0) != nil } }
}

enum SnapshotStore {
    /// Must match ZadWidgetsPlugin.swift (app target) and the App Group entitlement of both targets.
    static let appGroup = "group.com.zad.app"
    static let key = "snapshot"

    static func load() -> Snapshot? {
        // The phone's time zone as it is now, not as this process first read it (Foundation caches the system zone
        // until reset): the snapshot's tz check (WidgetModel.around) and the day keys then see a change of zone
        NSTimeZone.resetSystemTimeZone()
        guard let json = UserDefaults(suiteName: appGroup)?.string(forKey: key),
              let data = json.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(Snapshot.self, from: data)
    }

    static func labels() -> [String: String] { load()?.labels ?? [:] }
}

// MARK: - Pending-log queue

/// One tap on a widget, the Control or a notification action, waiting for the app to merge it.
/// Shared protocol with Android and src/pending.js:
/// {"id","date":"YYYY-MM-DD","prayer":"Fajr|Dhuhr|Asr|Maghrib|Isha",
///  "status":"congregation"|"ontime"|"remember"|"undo","at":<epoch ms>,"src":"widget"|"notif"|"control"|"lock"}
/// or a sunnah chip ticked (on: true) or cleared (on: false): status "sunnah" with "chip" (a madhhab item id such as
/// "asr-b4", or "witr" with prayer "Isha") and "on" (a JSON boolean).
struct PendingLog {
    let id: String
    let date: String
    let prayer: String
    let status: String
    let at: Double
    let src: String
    let chip: String?
    let on: Bool?

    init(id: String = UUID().uuidString, date: String, prayer: String, status: String, at: Double, src: String,
         chip: String? = nil, on: Bool? = nil) {
        self.id = id; self.date = date; self.prayer = prayer; self.status = status; self.at = at; self.src = src
        self.chip = chip; self.on = on
    }

    init?(_ o: [String: Any]) {
        guard let id = o["id"] as? String, let date = o["date"] as? String,
              let prayer = o["prayer"] as? String, let status = o["status"] as? String else { return nil }
        self.id = id; self.date = date; self.prayer = prayer; self.status = status
        self.at = (o["at"] as? NSNumber)?.doubleValue ?? 0
        self.src = o["src"] as? String ?? "widget"
        self.chip = o["chip"] as? String
        self.on = (o["on"] as? NSNumber)?.boolValue
    }

    var json: [String: Any] {
        var o: [String: Any] = ["id": id, "date": date, "prayer": prayer, "status": status, "at": Int64(at), "src": src]
        if let chip = chip, let on = on { o["chip"] = chip; o["on"] = on } // `on` serialises as true / false
        return o
    }
}

/// The queue lives in the App Group's UserDefaults under "pendingLogs" as a UTF-8 **JSON array string**
/// (the same way the snapshot is stored). The app reads it with ZadWidgets.getPending() and removes merged
/// entries with clearPending({ ids }) (ZadWidgetsPlugin.swift keeps its own copy of this code, in the app target).
/// Read-modify-write is serialised across the app and the extension with flock() on a file in the group container.
enum PendingStore {
    static let key = "pendingLogs"
    static let lockName = "pendingLogs.lock"
    /// Oldest entries are dropped beyond this (the app hasn't been opened for a very long time). The same as Android
    /// (WidgetStore.MAX_PENDING).
    static let maxEntries = 500

    private static var defaults: UserDefaults? { UserDefaults(suiteName: SnapshotStore.appGroup) }

    static func withLock<T>(_ body: () -> T) -> T {
        guard let dir = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: SnapshotStore.appGroup) else {
            return body()
        }
        let fd = open(dir.appendingPathComponent(lockName).path, O_CREAT | O_RDWR, 0o644)
        guard fd >= 0 else { return body() }
        defer { close(fd) }
        flock(fd, LOCK_EX)
        defer { flock(fd, LOCK_UN) }
        return body()
    }

    /// The raw entries (an unlocked read; writes go through append, under the lock).
    static func raw() -> [[String: Any]] {
        guard let d = defaults else { return [] }
        var data: Data?
        if let s = d.string(forKey: key) { data = s.data(using: .utf8) } else { data = d.data(forKey: key) }
        guard let bytes = data,
              let arr = (try? JSONSerialization.jsonObject(with: bytes)) as? [Any] else { return [] }
        return arr.compactMap { $0 as? [String: Any] }
    }

    static func load() -> [PendingLog] { raw().compactMap { PendingLog($0) } }

    private static func write(_ entries: [[String: Any]]) {
        guard let d = defaults else { return }
        let kept = Array(entries.suffix(maxEntries))
        guard let data = try? JSONSerialization.data(withJSONObject: kept),
              let s = String(data: data, encoding: .utf8) else { return }
        d.set(s, forKey: key)
    }

    /// Locked read-modify-write: `decide` gets the parsed queue and returns the entry to append (or nil for none).
    @discardableResult
    static func append(_ decide: ([PendingLog]) -> PendingLog?) -> PendingLog? {
        withLock { () -> PendingLog? in
            var entries = raw()
            guard let e = decide(entries.compactMap { PendingLog($0) }) else { return nil }
            entries.append(e.json)
            write(entries)
            return e
        }
    }
}

// MARK: - Model

/// What a widget shows at a moment. Port of widgetModel() in src/widgets.js (tests/widgets.test.js is
/// the specification), plus windowStart for the lock-screen progress, the pending-log overlay and the
/// one-tap actions.
struct WidgetModel {
    static let prayers = ["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"]

    /// What the focused (current) prayer offers. Once it is logged (in the app, or by a tap still in the queue) the
    /// widget moves straight on to the next prayer: there is no "logged ✓ · Undo" step, a mistaken tap is put right
    /// in the app.
    enum Action: Equatable {
        case idle            // next mode, or Show times only: nothing to tap
        case buttons         // the prayer's time is in and it isn't logged: Jamāʿah / On time (buttons(jumuah:))
        case remembrance     // excused day, the prayer's time is in: "Remembrance at prayer time"
    }

    struct Prayer: Identifiable {
        let p: String
        let name: String
        let time: Date
        let end: Date?
        /// congregation | ontime | madeup | missed | excused | now (time in, not logged) |
        /// late (time ended, not logged) | upcoming
        let state: String
        let sunnah: Bool?
        let focus: Bool
        let queued: Bool // the state comes from a widget tap the app hasn't merged yet
        var jumuah: Bool = false // Zuhr shown as Jumuʿah today (its buttons: Jumuʿah, Prayed Zuhr)
        var id: String { p }
        var isPrayed: Bool { ["congregation", "ontime", "madeup"].contains(state) }
        var begun: Bool { state != "upcoming" }
    }

    /// A one-tap sunnah chip (snapshot days[].sunnahChips, the unmerged queue laid over `done`).
    struct Chip: Identifiable {
        let id: String
        let label: String
        let witr: Bool
        let nafl: Bool
        var done: Bool
    }

    let date: String
    let hijri: String
    let isNow: Bool // true: focus is the prayer whose time is in now; false: counting down to the next one
    let action: Action
    let focusP: String
    let focusName: String
    let focusDate: String
    let focusTime: Date
    let countdownTo: Date
    let countdownLabel: String
    let windowStart: Date // start of the stretch the countdown runs across (for progress rings)
    let logURL: URL // the whole-widget tap
    let prayers: [Prayer]
    let prayed: Int
    let deeds: Snapshot.Deeds?
    let makeups: Int?
    let nextChange: Date?
    let labels: [String: String]
    let sister: Bool
    let showTimesOnly: Bool
    let lockDots: Bool
    let excusedToday: Bool
    /// The next prayer to start after now (in next mode, the focus itself).
    let upNextName: String?
    let upNextTime: Date?
    /// Sunnah chips the widgets offer (src/widgets.js widgetModel `chips`): the open prayer's, only before its fard
    /// is logged (action .buttons); once ʿIshāʾ is logged, its Witr until Fajr when not done in the app (ticked from
    /// the widget it stays, so it can be cleared). None with Show times only, on an excused day, after a missed fard.
    /// chipsP / chipsDate / chipsName: that prayer (chipsDate is yesterday for last night's ʿIshāʾ after midnight).
    var chips: [Chip] = []
    var chipsP: String? = nil
    var chipsDate: String? = nil
    var chipsName: String? = nil
    var sunnahOn: Bool = false
    /// Today, or the day of the prayer whose time is in (last night's ʿIshāʾ before Fajr), is excused (buildLock).
    var excusedNow: Bool = false
    /// The focus prayer shows as Jumuʿah (Zuhr on its day's days[].jumuah).
    var focusJumuah: Bool = false

    /// The one-tap log buttons of an open prayer (src/widgets.js widgetButtons): brothers (and "prefer not to say")
    /// Jamāʿah, On time; sisters On time; on Jumuʿah everyone it shows for Jumuʿah (logs congregation) and Prayed Zuhr
    /// (logs on time). solo: room for one button (the small widget): On time, or on Jumuʿah Jumuʿah.
    func buttons(jumuah: Bool, solo: Bool = false) -> [(status: String, label: String)] {
        let cong = (status: "congregation", label: label(jumuah ? "jumuah" : "jamaah"))
        let on = (status: "ontime", label: label(jumuah ? "prayedZuhr" : "onTime"))
        if jumuah { return solo ? [cong] : [cong, on] }
        return solo || sister ? [on] : [cong, on]
    }

    static let defaultLabels: [String: String] = [
        "next": "Next", "now": "Now", "left": "left", "until": "until", "toMiddle": "to middle of night",
        "prayed": "Prayed", "logToday": "Log today", "goodDeeds": "Good Deeds", "makeups": "{n} make-ups left",
        "makeupsOne": "{n} make-up left", "addDeed": "+ Add deed", "prayers": "prayers", "nextPrayer": "Next prayer",
        "stale": "Open Zad to update",
        "onTime": "On time", "congregation": "Congregation",
        "jamaah": "Jamāʿah", "jumuah": "Jumuʿah", "prayedZuhr": "Prayed Zuhr",
        "begins": "{p} begins {t}", "beginsShort": "Begins {t}", "remembrance": "Remembrance at prayer time",
        "remembranceShort": "Remembrance", "notLogged": "Not logged", "madeup": "Made up", "missed": "Missed",
        "excused": "Excused", "logOnTime": "Log {p} · on time", "logTile": "Log {p}", "nothingOpen": "Nothing to log now",
        "ends": "{p} · ends {t}", "nextAt": "Next {p} {t}",
        "in": "in",
        "sunnahWord": "Sunnah", "chipOff": "{p} sunnah, {t}: tap when prayed", "chipOn": "{p} sunnah, {t}: prayed, tap to clear",
        "witrOff": "Witr: tap when prayed", "witrOn": "Witr: prayed, tap to clear",
        "logAny": "Log a prayer", "logAnyShort": "Log prayer",
        "tzTitle": "Time zone changed", "tzBody": "Open Zad to update prayer times.",
    ] // = src/widgets.js WIDGET_LABELS ("in" is iPhone only; Siri's voice* words: ZadVoice.swift VoiceLog.defaults)

    static func label(_ key: String, _ labels: [String: String]) -> String {
        labels[key] ?? defaultLabels[key] ?? key
    }
    func label(_ key: String) -> String { WidgetModel.label(key, labels) }
    /// A label with {p} (a prayer name) and {t} (a time) filled in.
    func fill(_ key: String, p: String? = nil, t: Date? = nil) -> String {
        var s = label(key)
        if let p = p { s = s.replacingOccurrences(of: "{p}", with: p) }
        if let t = t { s = s.replacingOccurrences(of: "{t}", with: WidgetModel.fmtTime(t)) }
        return s
    }
    /// A label with {p} and {t} filled in with text (a chip's label for {t}).
    func fill(_ key: String, p: String, text: String) -> String {
        label(key).replacingOccurrences(of: "{p}", with: p).replacingOccurrences(of: "{t}", with: text)
    }

    var makeupsLabel: String? {
        guard let n = makeups else { return nil }
        return label(n == 1 ? "makeupsOne" : "makeups").replacingOccurrences(of: "{n}", with: String(n))
    }

    /// The label for a logged state ("On time", "Congregation", ...).
    func statusLabel(_ state: String) -> String {
        switch state {
        case "congregation": return label("congregation")
        case "ontime": return label("onTime")
        case "madeup": return label("madeup")
        case "missed": return label("missed")
        case "excused", "remember": return label("excused")
        case "late": return label("notLogged")
        default: return ""
        }
    }

    static func dayKey(_ d: Date) -> String {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = .current
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: d)
    }

    /// True when the phone shows 24-hour times (its region, or the 24-Hour Time switch). Read each time it is asked
    /// (it was read once per process, so a widget kept its old 12/24-hour format after the switch was changed).
    static var uses24h: Bool {
        let fmt = DateFormatter.dateFormat(fromTemplate: "j", options: 0, locale: Locale.autoupdatingCurrent) ?? ""
        return !fmt.contains("a")
    }

    /// "16:05" or "4:05 PM", following the phone's 12/24-hour setting.
    static func fmtTime(_ d: Date) -> String {
        let c = Calendar.current.dateComponents([.hour, .minute], from: d)
        let h = c.hour ?? 0, m = c.minute ?? 0
        if uses24h { return String(format: "%02d:%02d", h, m) }
        return String(format: "%d:%02d %@", h % 12 == 0 ? 12 : h % 12, m, h < 12 ? "AM" : "PM")
    }

    /// "5:12 AM" (kept for callers that want 12-hour regardless).
    static func fmt12(_ d: Date) -> String {
        let c = Calendar.current.dateComponents([.hour, .minute], from: d)
        let h = c.hour ?? 0, m = c.minute ?? 0
        return String(format: "%d:%02d %@", h % 12 == 0 ? 12 : h % 12, m, h < 12 ? "AM" : "PM")
    }

    /// Whole minutes left, rounded up so it never shows 0 before the time (fmtCountdown in src/widgets.js).
    static func minutesLeft(_ seconds: TimeInterval) -> Int { seconds <= 0 ? 0 : Int((seconds / 60).rounded(.up)) }

    /// "1h 24m" / "24m"
    static func fmtCountdown(_ seconds: TimeInterval) -> String {
        let m = minutesLeft(seconds), h = m / 60
        return (h > 0 ? "\(h)h " : "") + "\(m % 60)m"
    }

    /// "1 h 24 min" / "24 min"
    static func fmtCountdownLong(_ seconds: TimeInterval) -> String {
        let m = minutesLeft(seconds), h = m / 60
        return (h > 0 ? "\(h) h " : "") + "\(m % 60) min"
    }

    /// "1:24" / "0:24"
    static func fmtCountdownClock(_ seconds: TimeInterval) -> String {
        let m = minutesLeft(seconds)
        return String(format: "%d:%02d", m / 60, m % 60)
    }

    func countdown(at now: Date) -> String { WidgetModel.fmtCountdown(countdownTo.timeIntervalSince(now)) }
    func countdownLong(at now: Date) -> String { WidgetModel.fmtCountdownLong(countdownTo.timeIntervalSince(now)) }
    func countdownClock(at now: Date) -> String { WidgetModel.fmtCountdownClock(countdownTo.timeIntervalSince(now)) }

    /// "left · until 16:05" (now) or "until Zuhr" (next).
    var countdownSub: String {
        isNow ? "\(countdownLabel) · \(label("until")) \(WidgetModel.fmtTime(countdownTo))" : countdownLabel
    }

    /// The moment the minutes shown by the countdown next change (for per-minute timeline entries).
    func nextMinuteTick(after t: Date) -> Date? {
        let remaining = countdownTo.timeIntervalSince(t)
        guard remaining > 0 else { return nil }
        let k = WidgetModel.minutesLeft(remaining)
        return countdownTo.addingTimeInterval(-Double((k - 1) * 60) + 0.5)
    }

    /// now...countdownTo for a self-updating countdown (Text(timerInterval:)); never an inverted range.
    func timerRange(at now: Date) -> ClosedRange<Date> { now...max(now, countdownTo) }

    /// windowStart...countdownTo for a self-updating bar (ProgressView(timerInterval:)).
    var progressRange: ClosedRange<Date> { windowStart...max(windowStart, countdownTo) }

    /// 0...1 of the way from windowStart to countdownTo.
    func progress(at now: Date) -> Double {
        let total = countdownTo.timeIntervalSince(windowStart)
        guard total > 0 else { return 0 }
        return min(1, max(0, now.timeIntervalSince(windowStart) / total))
    }

    static func logLink(_ p: String, _ date: String) -> URL {
        URL(string: "zad://log?p=\(p)&d=\(date)")!
    }
    static let todayURL = URL(string: "zad://today")!
    static func openURL(_ view: String) -> URL { URL(string: "zad://open?v=\(view)")! }

    /// src/widgets.js SNAPSHOT_VERSION: any other version is not read (JS `snap.v !== SNAPSHOT_VERSION`).
    static let snapshotVersion = 1

    /// The snapshot's days around `now`: today (the day whose date is the phone's date) and the days before and after.
    struct Around {
        let today: Snapshot.Day
        let yesterday: Snapshot.Day?
        let tomorrow: Snapshot.Day?
    }

    /// Nil (the widgets then say "Open Zad to update", Siri "Open Zad once…") when there is no snapshot, it isn't
    /// version 1, it was built in another time zone (snap.tz), or today is missing or not usable (Day.usable). An
    /// unusable yesterday or tomorrow is left out. Shared by the widgets, the Control, the quick actions and Siri.
    static func around(_ snap: Snapshot?, now: Date) -> Around? {
        guard let snap = snap, snap.v == snapshotVersion else { return nil }
        if let tz = snap.tz, !tz.isEmpty, tz != TimeZone.current.identifier { return nil }
        let key = dayKey(now)
        guard let i = snap.days.firstIndex(where: { $0.date == key }), snap.days[i].usable else { return nil }
        let y: Snapshot.Day? = i > 0 && snap.days[i - 1].usable ? snap.days[i - 1] : nil
        let tm: Snapshot.Day? = i + 1 < snap.days.count && snap.days[i + 1].usable ? snap.days[i + 1] : nil
        return Around(today: snap.days[i], yesterday: y, tomorrow: tm)
    }

    /// The prayer whose time is in at `nowMs` (times.currentWindow; src/widgets.js widgetModel `cur`), with when its
    /// time ends (epoch ms). Before today's Fajr it is last night's: ʿIshāʾ, or, while last night's ʿIshāʾ hasn't
    /// begun yet (it can begin after midnight at high latitudes in summer; A4, 1 Jan 2027), last night's Maghrib.
    static func currentWindow(_ a: Around, nowMs: Double) -> (day: Snapshot.Day, p: String, end: Double)? {
        let today = a.today
        func t(_ d: Snapshot.Day, _ p: String) -> Double { d.time(p) ?? 0 }
        if nowMs < t(today, "Fajr") {
            guard let y = a.yesterday else { return nil }
            // (after midnight it is always past last night's Maghrib, so no check of that: as src/widgets.js)
            if nowMs < t(y, "Isha") { return (y, "Maghrib", t(y, "Isha")) }
            return (y, "Isha", t(today, "Fajr"))
        }
        for k in stride(from: prayers.count - 1, through: 0, by: -1) {
            let p = prayers[k]
            if nowMs < t(today, p) { continue }
            let end: Double?
            switch p {
            case "Fajr": end = t(today, "Sunrise")
            case "Isha": end = a.tomorrow.map { t($0, "Fajr") }
            default: end = t(today, prayers[k + 1])
            }
            if let end = end, nowMs < end { return (today, p, end) }
            return nil
        }
        return nil
    }

    /// The next prayer to begin after `nowMs` (src/widgets.js widgetModel `next`): last night's ʿIshāʾ when it begins
    /// after midnight and hasn't yet (A4), else the first of today's five still to come, else tomorrow's Fajr.
    static func nextPrayer(_ a: Around, nowMs: Double) -> (day: Snapshot.Day, p: String)? {
        func t(_ d: Snapshot.Day, _ p: String) -> Double { d.time(p) ?? 0 }
        if nowMs < t(a.today, "Fajr"), let y = a.yesterday, t(y, "Isha") > nowMs { return (y, "Isha") }
        if let np = prayers.first(where: { t(a.today, $0) > nowMs }) { return (a.today, np) }
        if let tm = a.tomorrow { return (tm, "Fajr") }
        return nil
    }

    /// Nil when there is no snapshot or it doesn't cover today (WidgetModel.around).
    /// `pending` is the queue of widget taps the app hasn't merged yet; it is laid over the snapshot.
    /// `respectTimesOnly: false` works out the actions even when Show times only is on (the Control and the
    /// intents' own checks use it). `forceTimesOnly: true` builds the Show times only picture whatever the setting
    /// (the lock screen on an excused day: buildLock).
    static func build(_ snap: Snapshot?, pending: [PendingLog] = [], now: Date, respectTimesOnly: Bool = true,
                      forceTimesOnly: Bool = false) -> WidgetModel? {
        guard let snap = snap, let ctx = around(snap, now: now) else { return nil }
        let todayKey = dayKey(now)
        let today = ctx.today, yesterday = ctx.yesterday, tomorrow = ctx.tomorrow
        let labels = defaultLabels.merging(snap.labels ?? [:]) { _, new in new }
        let timesOnly = forceTimesOnly || (respectTimesOnly && snap.showTimesOnly == true)
        let nowMs = now.timeIntervalSince1970 * 1000
        func t(_ d: Snapshot.Day, _ p: String) -> Double { d.time(p) ?? 0 }
        func date(_ ms: Double) -> Date { Date(timeIntervalSince1970: ms / 1000) }
        // Each day's own flag (the snapshot's top-level `excused` was the day it was built, so after midnight a
        // snapshot not rebuilt yet would wrongly mark the new day excused)
        func isExcused(_ d: Snapshot.Day) -> Bool { d.excused == true }
        /// What the app has recorded (nil: nothing). On an excused day the app reports "excused" for every prayer.
        func recorded(_ d: Snapshot.Day, _ p: String) -> String? {
            if let s0 = d.status?[p], let s = s0 { return s }
            return isExcused(d) ? "excused" : nil
        }
        func remembered(_ d: Snapshot.Day, _ p: String) -> Bool {
            if let r0 = d.remember?[p], let r = r0 { return r }
            return false
        }
        // The latest queued entry per day and prayer; an "undo" cancels the widget's log. A sunnah tick is not a
        // log of the prayer (and never undone by Undo): it only ticks or clears its chip, the latest tap winning.
        var latest: [String: PendingLog] = [:]
        var chipTaps: [String: Bool] = [:] // "date|prayer|chip" → on
        for e in pending.sorted(by: { $0.at < $1.at }) {
            if e.status == "sunnah" {
                if let chip = e.chip, let on = e.on { chipTaps[e.date + "|" + e.prayer + "|" + chip] = on }
                continue
            }
            latest[e.date + "|" + e.prayer] = e
        }
        /// A day's chips for one prayer, the queue laid over: (chip, done in the snapshot).
        func chipsOf(_ d: Snapshot.Day, _ p: String) -> [(chip: Chip, base: Bool)] {
            (d.sunnahChips?.byPrayer[p] ?? []).map { c -> (chip: Chip, base: Bool) in
                let base = c.done == true
                let done = chipTaps[d.date + "|" + p + "|" + c.id] ?? base
                return (Chip(id: c.id, label: c.label, witr: c.witr == true, nafl: c.nafl == true, done: done), base)
            }
        }
        func queued(_ d: Snapshot.Day, _ p: String) -> String? {
            guard let e = latest[d.date + "|" + p], e.status != "undo" else { return nil }
            return e.status
        }

        // The prayer whose time is in now (times.currentWindow; last night's Maghrib or ʿIshāʾ before Fajr)
        let cur = currentWindow(ctx, nowMs: nowMs)

        // What the current prayer offers. Logged (in the app, or by a tap still in the queue): nothing, so the widget
        // shows the next prayer at once (src/widgets.js widgetModel).
        var curAction: Action?
        if let c = cur {
            let rec = recorded(c.day, c.p), q = queued(c.day, c.p)
            if timesOnly {
                curAction = .idle
            } else if isExcused(c.day) && (rec == nil || rec == "excused") {
                if q == nil && !remembered(c.day, c.p) { curAction = .remembrance }
            } else if rec == nil && (q == nil || q == "remember") { // remembrance only counts on an excused day
                curAction = .buttons
            }
        }

        // The next prayer to start (last night's ʿIshāʾ when it begins after midnight)
        let next = nextPrayer(ctx, nowMs: nowMs)

        let isNow: Bool, action: Action, focusP: String, focusDay: Snapshot.Day, countdownTo: Double
        let countdownLabel: String, link: URL
        var windowStart: Double
        if let c = cur, let a = curAction {
            isNow = true
            action = a
            focusP = c.p; focusDay = c.day
            let best = c.p == "Isha" ? (c.day.ishaBest ?? 0) : 0
            let toBest = best > 0 && nowMs < best
            countdownTo = toBest ? best : c.end
            countdownLabel = label(toBest ? "toMiddle" : "left", labels)
            link = WidgetModel.logLink(c.p, c.day.date)
            windowStart = t(c.day, c.p)
        } else if let n = next {
            isNow = false
            action = .idle
            focusP = n.p; focusDay = n.day
            countdownTo = t(n.day, n.p)
            countdownLabel = label("until", labels) + " " + (n.day.names[n.p] ?? n.p)
            link = WidgetModel.todayURL
            // From the last prayer start (or sunrise) before now (last night's Maghrib too: ʿIshāʾ after midnight)
            let starts = (yesterday.map { [t($0, "Maghrib"), t($0, "Isha")] } ?? []) + (prayers + ["Sunrise"]).map { t(today, $0) }
            windowStart = starts.filter { $0 <= nowMs }.max() ?? (nowMs - 3_600_000)
        } else {
            return nil
        }
        if windowStart <= 0 { windowStart = nowMs - 3_600_000 }

        let focusToday = focusDay.date == todayKey
        var list: [Prayer] = []
        for (k, p) in prayers.enumerated() {
            let focus = focusToday && p == focusP
            let start = t(today, p)
            var endMs: Double?
            switch p {
            case "Fajr": endMs = today.time("Sunrise")
            case "Isha": endMs = tomorrow.map { t($0, "Fajr") }
            default: endMs = t(today, prayers[k + 1])
            }
            var state: String
            var fromQueue = false
            let rec = recorded(today, p)
            if let rec = rec, !(rec == "excused" && queued(today, p) != nil) {
                state = rec
            } else if let q = queued(today, p) {
                state = q == "remember" ? "excused" : q
                fromQueue = true
            } else if start > nowMs {
                state = "upcoming"
            } else if let e = endMs, nowMs < e {
                state = "now"
            } else {
                state = "late"
            }
            let sunnah: Bool? = today.sunnah?[p] ?? nil
            list.append(Prayer(p: p, name: today.names[p] ?? p, time: date(start), end: endMs.map(date), state: state,
                               sunnah: sunnah, focus: focus, queued: fromQueue, jumuah: p == "Dhuhr" && today.jumuah == true))
        }

        // The one-tap sunnah chips (src/widgets.js widgetModel `chips`)
        var chips: [Chip] = []
        var chipsAt: (day: Snapshot.Day, p: String)?
        if let c = cur, !timesOnly {
            let chipList = chipsOf(c.day, c.p)
            if curAction == .buttons {
                chips = chipList.map { $0.chip }
            } else if c.p == "Isha" {
                // ʿIshāʾ as logged (the app's record, else the widget's tap): prayed → its Witr stays until Fajr
                let rec = recorded(c.day, "Isha"), q = queued(c.day, "Isha")
                let st = (rec != nil && !(rec == "excused" && q != nil)) ? rec : q
                if let st = st, ["congregation", "ontime", "madeup"].contains(st) {
                    chips = chipList.filter { $0.chip.witr && !$0.base }.map { $0.chip }
                }
            }
            if !chips.isEmpty { chipsAt = (c.day, c.p) }
        }

        var deeds = snap.deeds
        if let d = deeds, d.date != todayKey {
            deeds = Snapshot.Deeds(date: d.date, done: 0, total: d.total, items: d.items.map { Snapshot.DeedItem(name: $0.name, done: false) })
        }

        // Next boundary: any prayer start, sunrise, middle of the night, or midnight
        var bounds: [Double] = []
        for d in snap.days { bounds += d.times?.values ?? []; bounds.append(d.ishaBest ?? 0) }
        if let midnight = Calendar.current.date(byAdding: .day, value: 1, to: Calendar.current.startOfDay(for: now)) {
            bounds.append(midnight.timeIntervalSince1970 * 1000)
        }
        let nextChange = bounds.filter { $0 > nowMs }.min().map(date)

        // The Hijri date changes at Maghrib (owner, 1 Jan 2027): from today's Maghrib, tomorrow's (nextChange already
        // has every Maghrib)
        var hijri = today.hijri ?? ""
        if nowMs >= t(today, "Maghrib"), let h = tomorrow?.hijri, !h.isEmpty { hijri = h }

        return WidgetModel(
            date: todayKey, hijri: hijri, isNow: isNow, action: action,
            focusP: focusP, focusName: focusDay.names[focusP] ?? focusP, focusDate: focusDay.date,
            focusTime: date(t(focusDay, focusP)), countdownTo: date(countdownTo), countdownLabel: countdownLabel,
            windowStart: date(windowStart), logURL: link, prayers: list,
            prayed: list.filter { $0.isPrayed }.count, deeds: deeds, makeups: snap.makeups,
            nextChange: nextChange, labels: labels, sister: snap.gender == "f", showTimesOnly: timesOnly,
            lockDots: snap.lockDots == true, excusedToday: isExcused(today),
            upNextName: next.map { $0.day.names[$0.p] ?? $0.p }, upNextTime: next.map { date(t($0.day, $0.p)) },
            chips: chips, chipsP: chipsAt?.p, chipsDate: chipsAt?.day.date,
            chipsName: chipsAt.map { $0.day.names[$0.p] ?? $0.p }, sunnahOn: snap.sunnahOn == true,
            excusedNow: isExcused(today) || (cur.map { isExcused($0.day) } ?? false),
            focusJumuah: focusP == "Dhuhr" && focusDay.jumuah == true)
    }

    /// The lock screen (accessory widgets): what build gives, except on an excused day (today, or last night's ʿIshāʾ
    /// before Fajr), which shows as Show times only would: the prayer whose time is in and the times, no dots, nothing
    /// about remembrance. A locked phone can be seen and picked up by anyone, so it never tells that the day is
    /// excused (privacy audit 24 Dec 2026, C1). The home screen keeps the full picture (Show times only hides it there).
    static func buildLock(_ snap: Snapshot?, pending: [PendingLog] = [], now: Date) -> WidgetModel? {
        guard let m = build(snap, pending: pending, now: now) else { return nil }
        if m.showTimesOnly || !m.excusedNow { return m }
        return build(snap, pending: pending, now: now, forceTimesOnly: true)
    }

    /// Whether prayer `p` of the snapshot's day `date` has begun at `now` (the rule for ticking a chip).
    static func begun(_ snap: Snapshot?, date: String, prayer: String, now: Date) -> Bool {
        guard let d = snap?.days.first(where: { $0.date == date }), let t = d.time(prayer), t > 0 else { return false }
        return t <= now.timeIntervalSince1970 * 1000
    }

    /// Sample day for previews and the widget gallery (ʿAsr open, 1 h 27 min left).
    static var placeholder: WidgetModel {
        let now = Date()
        let cal = Calendar.current
        func at(_ h: Int, _ m: Int) -> Date { cal.date(bySettingHour: h, minute: m, second: 0, of: now) ?? now }
        let asrStart = now.addingTimeInterval(-17 * 60), asrEnd = now.addingTimeInterval(87 * 60)
        let ps: [Prayer] = [
            Prayer(p: "Fajr", name: "Fajr", time: at(5, 52), end: at(7, 20), state: "ontime", sunnah: true, focus: false, queued: false),
            Prayer(p: "Dhuhr", name: "Zuhr", time: at(11, 56), end: asrStart, state: "congregation", sunnah: true, focus: false, queued: false),
            Prayer(p: "Asr", name: "ʿAsr", time: asrStart, end: asrEnd, state: "now", sunnah: false, focus: true, queued: false),
            Prayer(p: "Maghrib", name: "Maghrib", time: asrEnd, end: asrEnd.addingTimeInterval(95 * 60), state: "upcoming", sunnah: false, focus: false, queued: false),
            Prayer(p: "Isha", name: "ʿIshāʾ", time: asrEnd.addingTimeInterval(95 * 60), end: nil, state: "upcoming", sunnah: false, focus: false, queued: false),
        ]
        return WidgetModel(
            date: dayKey(now), hijri: "", isNow: true, action: .buttons, focusP: "Asr", focusName: "ʿAsr",
            focusDate: dayKey(now), focusTime: asrStart, countdownTo: asrEnd, countdownLabel: "left",
            windowStart: asrStart, logURL: todayURL, prayers: ps, prayed: 2, deeds: nil, makeups: nil, nextChange: nil,
            labels: defaultLabels, sister: false, showTimesOnly: false, lockDots: true, excusedToday: false,
            upNextName: "Maghrib", upNextTime: asrEnd)
    }
}
