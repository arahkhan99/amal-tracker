import Foundation
import WidgetKit

// The tasbīḥ +1 on the iPhone home screen (W4, iOS 17 interactive widgets; 31 Dec 2026).
// A line-by-line port of src/tasbih-widget.js (the reference: snapshot.tasbih, the queue, tbState,
// tasbihWidgetModel, tbTapEntry / tbUndoEntry / tbSwitchEntry, tbRing) and positionOf in src/tasbih.js.
// Widget target only (scripts/ios/add-widget-target.rb WIDGET_SOURCES). The app reads and clears the queue through
// ZadWidgetsPlugin (getPending → `tasbih`, clearPending, setSnapshot dropping `merged`), see docs/build/widgets.md.
//
// Queue (App Group UserDefaults "tasbihQueue", a JSON array string, under the same flock as "pendingLogs"):
//   { id, kind: "tb", def, unit, delta: 1 | -1, day: "YYYY-MM-DD", at: epoch ms, src: "widget" }
//   { id, kind: "tbsel", def, step: null, at, src: "widget" }   (⇄: the counter in use)

// MARK: - Snapshot (snapshot.tasbih)

struct TbStep: Decodable {
    let unit: String
    let name: String?
    let target: Int?
    let rounds: Int?

    private enum CodingKeys: String, CodingKey { case unit, name, target, rounds }
    /// name, target and rounds read leniently: a value of the wrong type (a target that isn't a whole number) is nil,
    /// never failing the whole tasbīḥ part. A step without a usable target makes its tasbīḥ a free count (TbDef.isFree), as
    /// src/tasbih-widget.js buildTasbihSnapshot sends it (free: a step lacks a whole target above 0).
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        unit = try c.decode(String.self, forKey: .unit)
        name = try? c.decodeIfPresent(String.self, forKey: .name)
        target = try? c.decodeIfPresent(Int.self, forKey: .target)
        rounds = try? c.decodeIfPresent(Int.self, forKey: .rounds)
    }
}

struct TbDef: Decodable {
    let id: String
    let name: String
    let free: Bool?
    let steps: [TbStep]

    /// A free count (no target). A step without a usable target is read as one too, so nothing divides by zero.
    var isFree: Bool { free == true || steps.contains { ($0.target ?? 0) <= 0 } }
}

struct TbDay: Decodable {
    let key: String
    let until: Double
    let counts: [String: Double]?
}

struct TbSnap: Decodable {
    let v: Int
    let cur: String?
    let step: Int?
    let defs: [TbDef]
    let days: [TbDay]?
    let hidden: Bool?
    let vibrate: String?
    let notify: Bool?
    let session: Double?
    let sessionKey: String?
    let merged: [String]?
    let labels: [String: String]?
}

enum TasbihStore {
    /// Only the tasbīḥ part, decoded on its own: a malformed part is read as none and never touches the prayer
    /// snapshot (SnapshotStore.load decodes the same JSON separately and ignores `tasbih`).
    private struct Wrap: Decodable { let tasbih: TbSnap? }

    static func load() -> TbSnap? {
        guard let json = UserDefaults(suiteName: SnapshotStore.appGroup)?.string(forKey: SnapshotStore.key),
              let data = json.data(using: .utf8),
              let w = try? JSONDecoder().decode(Wrap.self, from: data),
              let tb = w.tasbih, tb.v == 1 else { return nil }
        let defs = tb.defs.filter { !$0.steps.isEmpty }
        return defs.isEmpty ? nil : tb
    }
}

// MARK: - Queue

enum TasbihQueue {
    static let key = "tasbihQueue"
    /// The most entries the queue holds (src/tasbih-widget.js TB_QUEUE_MAX, Android WidgetStore.MAX_TB: keep them the
    /// same; about 330 KB of JSON when full, as every tap reads and writes the whole queue in a widget extension's
    /// small memory and time). Once full a tap is refused and the widget says "Open Zad to keep counting": an older,
    /// counted tap is never dropped.
    static let maxEntries = 2000

    static func isFull(_ entries: [[String: Any]]) -> Bool { entries.count >= maxEntries }

    private static var defaults: UserDefaults? { UserDefaults(suiteName: SnapshotStore.appGroup) }

    /// The raw entries (an unlocked read; writes go through append, under PendingStore's lock).
    static func raw() -> [[String: Any]] {
        guard let d = defaults else { return [] }
        var data: Data?
        if let s = d.string(forKey: key) { data = s.data(using: .utf8) } else { data = d.data(forKey: key) }
        guard let bytes = data,
              let arr = (try? JSONSerialization.jsonObject(with: bytes)) as? [Any] else { return [] }
        return arr.compactMap { $0 as? [String: Any] }
    }

    private static func write(_ entries: [[String: Any]]) {
        guard let d = defaults else { return }
        guard let data = try? JSONSerialization.data(withJSONObject: entries),
              let s = String(data: data, encoding: .utf8) else { return }
        d.set(s, forKey: key)
    }

    /// Locked read-modify-write: `decide` gets the snapshot and the raw queue, both read inside the lock, and returns the
    /// entry to append (or nil for none). Nil too when the queue is full (isFull): nothing is dropped to make room.
    /// The snapshot is read under the same lock because the app's setSnapshot stores a new one and drops its merged ids
    /// from the queue in one locked step (ZadWidgetsPlugin.swift): a snapshot read before the lock could meet a queue
    /// already trimmed, and the tap would be counted on the wrong step.
    @discardableResult
    static func append(_ decide: (TbSnap, [[String: Any]]) -> [String: Any]?) -> [String: Any]? {
        PendingStore.withLock { () -> [String: Any]? in
            var entries = raw()
            guard !isFull(entries), let tb = TasbihStore.load(), let e = decide(tb, entries) else { return nil }
            entries.append(e)
            write(entries)
            return e
        }
    }
}

/// One queue entry, checked as src/tasbih-widget.js validTbEntry.
struct TbEntry {
    let id: String
    let kind: String
    let def: String
    let unit: String
    let delta: Int
    let day: String
    let step: Int?
    let at: Double

    init?(_ o: [String: Any]) {
        guard let id = o["id"] as? String, !id.isEmpty, id.count <= 100,
              let atN = o["at"] as? NSNumber, atN.doubleValue.isFinite, atN.doubleValue > 0,
              let def = o["def"] as? String, !def.isEmpty, def.count <= 40,
              let kind = o["kind"] as? String else { return nil }
        self.id = id; self.def = def; self.kind = kind; self.at = atN.doubleValue
        if kind == "tbsel" {
            // null / missing, or a whole number 0…9 (JS Number.isInteger: never a JSON true / false, which
            // JSONSerialization also hands over as an NSNumber)
            if o["step"] == nil || o["step"] is NSNull {
                step = nil
            } else if let s = o["step"] as? NSNumber, CFGetTypeID(s as CFTypeRef) != CFBooleanGetTypeID(),
                      s.doubleValue == s.doubleValue.rounded(), s.doubleValue >= 0, s.doubleValue < 10 {
                step = s.intValue
            } else { return nil }
            unit = ""; delta = 0; day = ""
        } else if kind == "tb" {
            guard let unit = o["unit"] as? String, !unit.isEmpty, unit.count <= 40,
                  let d = o["delta"] as? NSNumber, d.doubleValue == 1 || d.doubleValue == -1,
                  let day = o["day"] as? String, TasbihModel.isKey(day) else { return nil }
            self.unit = unit; self.delta = d.intValue; self.day = day; step = nil
        } else { return nil }
    }
}

// MARK: - Model

/// Where a tasbīḥ stands (src/tasbih.js positionOf).
struct TbPos {
    let sets: Int
    let step: Int
    let n: Int
    let total: Int?
    let target: Int?
    let round: Int
    let rounds: Int
    let inRound: Int
    let stepsDone: Int
    let free: Bool
}

struct TbRing {
    let n: Int
    let on: Int
    let seps: [Int]
}

/// What the tasbīḥ widgets show (src/tasbih-widget.js tasbihWidgetModel).
struct TasbihModel {
    let key: String
    let until: Double // when the tasbīḥ day changes (Infinity past the snapshot)
    let id: String
    let name: String
    let dhikr: String
    let kicker: String?
    let count: Int
    let target: Int?
    let countLabel: String
    let title: String
    let n: Int
    let step: Int
    let steps: Int
    let round: Int
    let rounds: Int
    let sets: Int
    let free: Bool
    let hidden: Bool
    let ring: TbRing
    let progress: Double
    /// The queue is full (TasbihQueue.isFull): taps are refused until the app merges it; the widget says label "full".
    let full: Bool
    let labels: [String: String]

    static let defaultLabels: [String: String] = [
        "generic": "Tasbīḥ", "of": "of {t}", "ofRound": "of {t} · round {r} of {rs}", "counted": "counted",
        "stepOf": "{a} of {b}", "roundOf": "Round {r} of {rs}", "plus": "+1", "undo": "Undo", "stop": "Stop",
        "next": "Next dhikr", "countOne": "Count one", "undoOne": "Undo one", "done": "{name} done",
        "open": "Open Zad to use the counter", "full": "Open Zad to keep counting",
    ]

    func label(_ k: String) -> String { labels[k] ?? TasbihModel.defaultLabels[k] ?? "" }
    static func label(_ k: String, _ tb: TbSnap?) -> String { tb?.labels?[k] ?? defaultLabels[k] ?? "" }

    static func isKey(_ s: String) -> Bool { s.range(of: "^\\d{4}-\\d{2}-\\d{2}$", options: .regularExpression) != nil }

    private static let numberFormatter: NumberFormatter = {
        let f = NumberFormatter()
        f.locale = Locale(identifier: "en_US")
        f.numberStyle = .decimal
        f.maximumFractionDigits = 0
        return f
    }()
    /// "1,000" (en-US grouping, as the app's toLocaleString("en-US")).
    static func num(_ n: Int) -> String { numberFormatter.string(from: NSNumber(value: n)) ?? "\(n)" }

    /// "{a} of {b}" with the values filled in (unknown placeholders stay).
    static func fill(_ s: String, _ values: [String: String]) -> String {
        var out = s
        for (k, v) in values { out = out.replacingOccurrences(of: "{\(k)}", with: v) }
        return out
    }

    // positionOf
    static func position(_ def: TbDef, _ counts: [String: Int], prefer: Int?) -> TbPos {
        let c = def.steps.map { max(0, counts[$0.unit] ?? 0) }
        if def.isFree {
            return TbPos(sets: 0, step: 0, n: c[0], total: nil, target: nil, round: 0, rounds: 1, inRound: c[0], stepsDone: 0, free: true)
        }
        let T = def.steps.map { ($0.target ?? 1) * max(1, $0.rounds ?? 1) }
        var sets = Int.max
        for i in c.indices { sets = min(sets, c[i] / T[i]) }
        func open(_ i: Int) -> Bool { c[i] < (sets + 1) * T[i] }
        var step: Int
        if let p = prefer, p >= 0, p < c.count, open(p) {
            step = p
        } else {
            step = c.indices.first(where: { open($0) }) ?? -1
        }
        if step < 0 { step = 0 }
        let s = def.steps[step]
        let target = s.target ?? 1
        let n = c[step] - sets * T[step]
        return TbPos(sets: sets, step: step, n: n, total: T[step], target: target, round: n / target,
                     rounds: max(1, s.rounds ?? 1), inRound: n % target,
                     stepsDone: c.indices.filter { !open($0) }.count, free: false)
    }

    // tbWindow
    static func window(_ tb: TbSnap, _ nowMs: Double) -> (key: String, until: Double, counts: [String: Int]) {
        let days = (tb.days ?? []).filter { isKey($0.key) }
        for w in days where nowMs < w.until {
            var counts: [String: Int] = [:]
            for (u, n) in w.counts ?? [:] where n.isFinite && n > 0 { counts[u] = Int(n.rounded(.down)) }
            return (w.key, w.until, counts)
        }
        return fallback(days, nowMs)
    }

    // tbFallback: past the snapshot's last day, still before Fajr is the day before, with Fajr at the time of day of the
    // last known one (the last window's end), so a count at 3 am never lands on the new calendar day. No counts.
    static func fallback(_ days: [TbDay], _ nowMs: Double) -> (key: String, until: Double, counts: [String: Int]) {
        let now = Date(timeIntervalSince1970: nowMs / 1000)
        let plain: (key: String, until: Double, counts: [String: Int]) = (WidgetModel.dayKey(now), .infinity, [:])
        guard let last = days.last, last.until.isFinite, last.until > 0 else { return plain }
        let cal = Calendar.current
        let f = cal.dateComponents([.hour, .minute, .second], from: Date(timeIntervalSince1970: last.until / 1000))
        let ms = last.until.truncatingRemainder(dividingBy: 1000) // the milliseconds, as the JS keeps them
        guard let today = cal.date(bySettingHour: f.hour ?? 0, minute: f.minute ?? 0, second: f.second ?? 0, of: now) else { return plain }
        let todayMs = today.timeIntervalSince1970 * 1000 + ms
        if nowMs < todayMs {
            let y = cal.date(byAdding: .day, value: -1, to: now) ?? now
            return (WidgetModel.dayKey(y), todayMs, [:])
        }
        let next = cal.date(byAdding: .day, value: 1, to: today).map { $0.timeIntervalSince1970 * 1000 + ms } ?? .infinity
        return (WidgetModel.dayKey(now), next, [:])
    }

    private static func preferDone(_ def: TbDef?, _ counts: [String: Int], _ prefer: Int?, _ unit: String) -> Bool {
        guard let p = prefer, let def = def, p >= 0, p < def.steps.count, def.steps[p].unit == unit else { return false }
        return position(def, counts, prefer: p).step != p
    }

    struct State {
        let key: String
        let until: Double
        let counts: [String: Int]
        let def: TbDef
        let prefer: Int?
    }

    // tbState: the snapshot with the unmerged queue laid over it
    static func state(_ tb: TbSnap, _ queue: [[String: Any]], _ nowMs: Double) -> State? {
        let defs = tb.defs.filter { !$0.steps.isEmpty }
        guard let first = defs.first else { return nil }
        func find(_ id: String) -> TbDef? { defs.first { $0.id == id } }
        let w = window(tb, nowMs)
        let merged = Set(tb.merged ?? [])
        var counts = w.counts
        var cur = (tb.cur.flatMap { find($0) } ?? first).id
        var prefer: Int? = tb.step
        let list = queue.compactMap { TbEntry($0) }.filter { !merged.contains($0.id) }
            .sorted { $0.at != $1.at ? $0.at < $1.at : $0.id < $1.id }
        for e in list {
            if e.kind == "tbsel" {
                if find(e.def) != nil { cur = e.def; prefer = e.step }
                continue
            }
            if e.day != w.key { continue }
            let had = counts[e.unit] ?? 0
            if e.delta < 0 && had == 0 { continue }
            counts[e.unit] = max(0, had + e.delta)
            if e.def == cur && e.delta > 0 && preferDone(find(cur), counts, prefer, e.unit) { prefer = nil }
        }
        guard let def = find(cur) else { return nil }
        return State(key: w.key, until: w.until, counts: counts, def: def, prefer: prefer)
    }

    // tbRing
    static func ring(_ def: TbDef, _ p: TbPos) -> TbRing {
        if p.free { return TbRing(n: 33, on: p.n > 0 ? ((p.n - 1) % 33) + 1 : 0, seps: []) }
        let t = p.target ?? 1
        if t > 100 { return TbRing(n: 100, on: p.inRound * 100 / t, seps: []) }
        return TbRing(n: t, on: p.inRound, seps: t == 100 ? [32, 65] : [])
    }

    // tasbihWidgetModel (no notification on iPhone, so no stoppedAt)
    static func build(_ tb: TbSnap?, queue: [[String: Any]], now: Date) -> TasbihModel? {
        guard let tb = tb, tb.v == 1 else { return nil }
        let nowMs = (now.timeIntervalSince1970 * 1000).rounded()
        guard let s = state(tb, queue, nowMs) else { return nil }
        var L = defaultLabels
        for (k, v) in tb.labels ?? [:] { L[k] = v }
        let def = s.def, p = position(def, s.counts, prefer: s.prefer)
        let hidden = tb.hidden == true, st = def.steps[p.step]
        let generic = L["generic"] ?? "Tasbīḥ"
        let name = hidden ? generic : def.name
        let dhikr = hidden ? generic : (st.name ?? def.name)
        var kicker: String? = nil
        if def.steps.count > 1 {
            let of = fill(L["stepOf"] ?? "", ["a": "\(p.step + 1)", "b": "\(def.steps.count)"])
            kicker = hidden ? of : "\(def.name) · \(of)"
        } else if !p.free && p.rounds > 1 {
            kicker = fill(L["roundOf"] ?? "", ["r": "\(p.round + 1)", "rs": "\(p.rounds)"])
        }
        let count = p.free ? p.n : p.inRound
        let t = p.target ?? 0
        let countLabel: String
        if p.free { countLabel = L["counted"] ?? "" }
        else if p.rounds > 1 { countLabel = fill(L["ofRound"] ?? "", ["t": num(t), "r": "\(p.round + 1)", "rs": "\(p.rounds)"]) }
        else { countLabel = fill(L["of"] ?? "", ["t": num(t)]) }
        let title = p.free ? "\(dhikr) · \(num(count))" : "\(dhikr) · \(num(count)) / \(num(t))"
        return TasbihModel(key: s.key, until: s.until, id: def.id, name: name, dhikr: dhikr, kicker: kicker, count: count,
                           target: p.free ? nil : t, countLabel: countLabel, title: title, n: p.n, step: p.step,
                           steps: def.steps.count, round: p.round, rounds: p.rounds, sets: p.sets, free: p.free,
                           hidden: hidden, ring: ring(def, p), progress: p.free || t == 0 ? 0 : Double(p.inRound) / Double(t),
                           full: TasbihQueue.isFull(queue), labels: L)
    }

    // MARK: entries (tbTapEntry, tbUndoEntry, tbSwitchEntry)

    /// A +1: the entry to queue and its event ("tick" | "round" | "step" | "set"), or nil without a snapshot.
    static func tapEntry(_ tb: TbSnap, _ queue: [[String: Any]], _ nowMs: Double, id: String = UUID().uuidString,
                         src: String = "widget") -> (entry: [String: Any], event: String)? {
        guard let s = state(tb, queue, nowMs) else { return nil }
        let def = s.def, before = position(def, s.counts, prefer: s.prefer)
        let unit = def.steps[before.step].unit
        let entry: [String: Any] = ["id": id, "kind": "tb", "def": def.id, "unit": unit, "delta": 1, "day": s.key,
                                    "at": Int64(nowMs), "src": src]
        var counts = s.counts
        counts[unit] = (counts[unit] ?? 0) + 1
        let after = position(def, counts, prefer: preferDone(def, counts, s.prefer, unit) ? nil : s.prefer)
        var event = "tick"
        if !before.free, let total = before.total, let target = before.target {
            if after.sets > before.sets { event = "set" }
            else if before.n + 1 >= total { event = "step" }
            else if (before.inRound + 1) % target == 0 { event = "round" }
        }
        return (entry, event)
    }

    /// An Undo: the step under way, else the one before (src/tasbih.js undo without a last unit). Nil: nothing to undo.
    static func undoEntry(_ tb: TbSnap, _ queue: [[String: Any]], _ nowMs: Double, id: String = UUID().uuidString,
                          src: String = "widget") -> [String: Any]? {
        guard let s = state(tb, queue, nowMs) else { return nil }
        let def = s.def, p = position(def, s.counts, prefer: s.prefer), k = def.steps.count
        for back in 0...k {
            let i = (p.step - back + k * 2) % k, u = def.steps[i].unit
            if back == 0 ? p.n > 0 : (s.counts[u] ?? 0) > 0 {
                return ["id": id, "kind": "tb", "def": def.id, "unit": u, "delta": -1, "day": s.key, "at": Int64(nowMs), "src": src]
            }
        }
        return nil
    }

    /// ⇄: the next tasbīḥ in list order (after the last, the first).
    static func switchEntry(_ tb: TbSnap, _ queue: [[String: Any]], _ nowMs: Double, id: String = UUID().uuidString,
                            src: String = "widget") -> [String: Any]? {
        guard let s = state(tb, queue, nowMs) else { return nil }
        let defs = tb.defs.filter { !$0.steps.isEmpty }
        guard let i = defs.firstIndex(where: { $0.id == s.def.id }) else { return nil }
        return ["id": id, "kind": "tbsel", "def": defs[(i + 1) % defs.count].id, "step": NSNull(), "at": Int64(nowMs), "src": src]
    }
}

// MARK: - Actions (the widget's App Intents)

enum TasbihActions {
    static let kind = "ZadTasbih"
    /// Opens the app on the counter (src/widget-bridge.js handles the link).
    static let url = URL(string: "zad://tasbih")!

    @discardableResult
    static func plus(now: Date = Date()) -> Bool { run(now) { tb, q, ms in TasbihModel.tapEntry(tb, q, ms)?.entry } }
    @discardableResult
    static func undo(now: Date = Date()) -> Bool { run(now) { tb, q, ms in TasbihModel.undoEntry(tb, q, ms) } }
    @discardableResult
    static func next(now: Date = Date()) -> Bool { run(now) { tb, q, ms in TasbihModel.switchEntry(tb, q, ms) } }

    /// Under the queue's lock: read the snapshot and the queue (both inside it, TasbihQueue.append), work out the entry,
    /// append it (not when the queue is full); then redraw.
    private static func run(_ now: Date, _ make: (TbSnap, [[String: Any]], Double) -> [String: Any]?) -> Bool {
        let ms = (now.timeIntervalSince1970 * 1000).rounded()
        let added = TasbihQueue.append { tb, q in make(tb, q, ms) } != nil
        WidgetCenter.shared.reloadTimelines(ofKind: kind)
        return added
    }
}
