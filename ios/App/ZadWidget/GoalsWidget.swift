import WidgetKit
import SwiftUI
import AppIntents

// The Goals widget (1 Jan 2027): today's goals, each with its ring or met / exceeded tick, on the home screen.
// small = the day's ring "2/5" and the first goal not yet done; medium = up to six goals in two columns with
// "2 of 5 done". Home screen only (no lock-screen kind, so no goal ever shows on the lock screen).
// GoalsModel is a line-by-line port of goalsWidgetModel and glTapEntry in src/goals-widget.js (the reference; its
// header is the snapshot.goals and queue format; Android: widget/GoalsModel.java). The app works out each day (today
// and the next two); the widget picks today's, so it turns at midnight. A tap opens Progress → Goals (zad://goals); a
// goal's row that goal. Since 2 Jan 2027 a goal entered by hand has a +1 (or ✓) on its row in the medium widget
// (iOS 17+: GoalPlusIntent queues it in "goalsQueue" without opening Zad, and the row redraws at once with the queue
// laid over; the app merges it on open, src/goals-widget.js applyGoalsQueue). iOS 16: no button (the row opens the goal).
// Widget target only (scripts/ios/add-widget-target.rb WIDGET_SOURCES). Uses Pal, Z, StaleView and the background
// helpers from ZadWidget.swift.

// MARK: - Snapshot (snapshot.goals)

/// item.hand: a goal entered by hand (src/goals-widget.js handOf): its button and the numbers to redraw its row.
/// Read leniently: a value of the wrong type is nil, never failing the goals part.
struct GoalHand: Decodable {
    var op: String?
    var step: Int?
    var v: Double?
    var n: Double?
    var s: Double?
    var on: Bool?
    var at: String?
    var lt: String?
    var lbl: String?
    var aria: String?

    private enum CodingKeys: String, CodingKey { case op, step, v, n, s, on, at, lt, lbl, aria }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        op = try? c.decodeIfPresent(String.self, forKey: .op)
        step = try? c.decodeIfPresent(Int.self, forKey: .step)
        v = try? c.decodeIfPresent(Double.self, forKey: .v)
        n = try? c.decodeIfPresent(Double.self, forKey: .n)
        s = try? c.decodeIfPresent(Double.self, forKey: .s)
        on = try? c.decodeIfPresent(Bool.self, forKey: .on)
        at = try? c.decodeIfPresent(String.self, forKey: .at)
        lt = try? c.decodeIfPresent(String.self, forKey: .lt)
        lbl = try? c.decodeIfPresent(String.self, forKey: .lbl)
        aria = try? c.decodeIfPresent(String.self, forKey: .aria)
    }

    /// "plus" or "tick" (anything else is read as "plus", as Android does).
    var kind: String { op == "tick" ? "tick" : "plus" }
}

struct GoalItem: Decodable {
    let id: String
    let name: String
    var amt: String?
    var state: String?
    var frac: Double?
    var line: String?
    var hand: GoalHand? = nil
    /// The row's button ("plus" / "tick"), or nil: worked out by GoalsModel.build, never read from the snapshot.
    var btn: String? = nil

    private enum CodingKeys: String, CodingKey { case id, name, amt, state, frac, line, hand }

    var done: Bool { state == "met" || state == "ex" }
}

struct GoalDay: Decodable {
    let date: String
    let done: Int?
    let of: Int?
    let items: [GoalItem]?
}

struct GoalsSnap: Decodable {
    let v: Int
    let hidden: Bool?
    let any: Bool?
    let days: [GoalDay]?
    let merged: [String]?
    let labels: [String: String]?
}

enum GoalsStore {
    /// Only the goals part, decoded on its own: a malformed part is read as none and never touches the prayer snapshot.
    private struct Wrap: Decodable { let goals: GoalsSnap? }

    static func load() -> GoalsSnap? {
        guard let json = UserDefaults(suiteName: SnapshotStore.appGroup)?.string(forKey: SnapshotStore.key),
              let data = json.data(using: .utf8),
              let w = try? JSONDecoder().decode(Wrap.self, from: data),
              let g = w.goals, g.v == 1 else { return nil }
        return g
    }
}

// MARK: - Queue (the +1 / ✓)

enum GoalsQueue {
    static let key = "goalsQueue"
    /// The most entries the queue holds (src/goals-widget.js GL_QUEUE_MAX, Android WidgetStore.MAX_GL: keep them the
    /// same). Once full the buttons go until the app has merged it: nothing queued is dropped.
    static let maxEntries = 500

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
        guard let d = defaults,
              let data = try? JSONSerialization.data(withJSONObject: entries),
              let s = String(data: data, encoding: .utf8) else { return }
        d.set(s, forKey: key)
    }

    /// Locked read-modify-write, as TasbihQueue.append: `decide` gets the snapshot's goals part and the raw queue, both
    /// read inside the lock (the app's setSnapshot drops its merged ids from the queue under it), and returns the entry
    /// to append or nil. Nil too when the queue is full.
    @discardableResult
    static func append(_ decide: (GoalsSnap?, [[String: Any]]) -> [String: Any]?) -> [String: Any]? {
        PendingStore.withLock { () -> [String: Any]? in
            var entries = raw()
            guard !isFull(entries), let e = decide(GoalsStore.load(), entries) else { return nil }
            entries.append(e)
            write(entries)
            return e
        }
    }
}

/// One queue entry, checked as src/goals-widget.js validGlEntry.
struct GlEntry {
    let id: String
    let goal: String
    let op: String
    let delta: Double
    let day: String

    init?(_ o: [String: Any]) {
        guard (o["kind"] as? String) == "goal",
              let id = o["id"] as? String, !id.isEmpty, id.count <= 100,
              ((o["at"] as? NSNumber)?.doubleValue ?? 0) > 0,
              let goal = o["goal"] as? String, goal.range(of: "^[A-Za-z0-9_-]{1,40}$", options: .regularExpression) != nil,
              let day = o["day"] as? String, day.range(of: "^\\d{4}-\\d{2}-\\d{2}$", options: .regularExpression) != nil,
              let op = o["op"] as? String else { return nil }
        var delta = 1.0
        if op == "plus" {
            guard let d = (o["delta"] as? NSNumber)?.doubleValue, d == d.rounded(), d > 0, d <= 1000 else { return nil }
            delta = d
        } else if op != "tick" {
            return nil
        }
        self.id = id
        self.goal = goal
        self.op = op
        self.delta = delta
        self.day = day
    }
}

enum GoalsActions {
    static let kind = "ZadGoals"

    /// A +1 / ✓ on goal `goal`: queued if the widget offers it now (GoalsModel.tapEntry, worked out under the queue's
    /// lock), then the Goals widgets redraw with it laid over.
    @discardableResult
    static func tap(goal: String, now: Date = Date()) -> Bool {
        let added = GoalsQueue.append { gs, q in GoalsModel.tapEntry(gs, q, now: now, goal: goal) } != nil
        WidgetCenter.shared.reloadTimelines(ofKind: kind)
        return added
    }
}

@available(iOS 17.0, *)
struct GoalPlusIntent: AppIntent {
    static let title: LocalizedStringResource = "Add to a goal"
    static let isDiscoverable: Bool = false
    static let openAppWhenRun: Bool = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

    @Parameter(title: "Goal") var goal: String

    init() {}

    init(goal: String) {
        self.goal = goal
    }

    func perform() async throws -> some IntentResult {
        GoalsActions.tap(goal: goal)
        return .result()
    }
}

// MARK: - Model

struct GoalsModel {
    static let shown = 6 // src/goals-widget.js GOALS_SHOWN
    static let kept = 8  // src/goals-widget.js GOALS_MAX
    static let url = URL(string: "zad://goals")!
    static func goalURL(_ id: String) -> URL {
        var c = URLComponents(string: "zad://goals")!
        c.queryItems = [URLQueryItem(name: "id", value: id)]
        return c.url ?? url
    }

    static let defaults: [String: String] = [
        "title": "Goals", "doneOf": "{a} of {b} done", "more": "+{n} more", "none": "Nothing due today",
        "empty": "No goals yet", "hidden": "Open Zad to see your goals", "stale": "Open Zad to update",
        "done": "done", "notYet": "not yet", "full": "Open Zad to add more",
    ]
    static func label(_ k: String, _ labels: [String: String]?) -> String {
        if let v = labels?[k], !v.isEmpty { return v }
        return defaults[k] ?? k
    }

    var message: String?
    var title: String
    var items: [GoalItem] = []
    var done = 0, of = 0, more = 0
    var head = "", count = ""
    var frac: Double = 0
    var full = false
    var labels: [String: String]

    func label(_ k: String) -> String { GoalsModel.label(k, labels) }

    /// Local "YYYY-MM-DD".
    static func keyOf(_ d: Date) -> String {
        let c = Calendar.current.dateComponents([.year, .month, .day], from: d)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    /// As src/goals-widget.js num: whole numbers with "," (1,000), else one decimal.
    static func num(_ x: Double) -> String {
        let f = NumberFormatter()
        f.locale = Locale(identifier: "en_US")
        f.numberStyle = .decimal
        f.minimumFractionDigits = 0
        f.maximumFractionDigits = 1
        return f.string(from: NSNumber(value: x)) ?? String(x)
    }

    /// overlaid (src/goals-widget.js): the queued taps (plus steps `add`, a tick) laid over the row. Whether it changed.
    static func overlay(_ it: inout GoalItem, add: Double, tick: Bool) -> Bool {
        guard var h = it.hand else { return false }
        let hv = h.v ?? 0, n = h.n ?? 0, s = h.s ?? 0
        var v = hv
        if h.kind == "plus" && add > 0 {
            v = hv + add
        } else if h.kind == "tick" && tick && h.on != true {
            v = hv + 1
            h.on = true
        } else {
            return false
        }
        it.state = n > 0 && v >= n ? (s > 0 && v >= s ? "ex" : "met") : "open"
        let at = h.at ?? ""
        it.amt = at.isEmpty ? "" : at.replacingOccurrences(of: "{v}", with: num(v))
        it.frac = n > 0 ? (Swift.max(0, Swift.min(1, v / n)) * 100).rounded() / 100 : 0
        it.line = (h.lt ?? "").replacingOccurrences(of: "{v}", with: num(v))
        h.v = v
        it.hand = h
        return true
    }

    /// Nil when there is no goals part (goals off, Zad not opened since this version) or it doesn't cover today.
    /// `queue`: the unmerged goals queue (GoalsQueue.raw), laid over the rows (goalsWidgetModel's queue).
    static func build(_ gs: GoalsSnap?, now: Date, shown: Int = GoalsModel.shown, queue: [[String: Any]] = []) -> GoalsModel? {
        guard let gs = gs, gs.v == 1 else { return nil }
        let labels = gs.labels ?? [:]
        var m = GoalsModel(message: nil, title: label("title", labels), labels: labels)
        if gs.hidden == true { m.message = m.label("hidden"); return m }
        if gs.any != true { m.message = m.label("empty"); return m }
        let today = keyOf(now)
        guard let day = (gs.days ?? []).first(where: { $0.date == today }) else { return nil }
        let of = day.of ?? 0
        if of <= 0 { m.message = m.label("none"); return m }
        // the unmerged queue's taps on today, by goal (queuedOn)
        let merged = Set(gs.merged ?? [])
        var add: [String: Double] = [:]
        var ticked = Set<String>()
        for o in queue {
            guard let e = GlEntry(o), !merged.contains(e.id), e.day == today else { continue }
            if e.op == "plus" { add[e.goal, default: 0] += e.delta } else { ticked.insert(e.goal) }
        }
        m.full = GoalsQueue.isFull(queue)
        var done = day.done ?? 0
        var items: [GoalItem] = []
        for var it in day.items ?? [] {
            let was = (it.state ?? "open") != "open"
            if overlay(&it, add: add[it.id] ?? 0, tick: ticked.contains(it.id)) {
                done += ((it.state ?? "open") != "open" ? 1 : 0) - (was ? 1 : 0)
            }
            if items.count < shown {
                if let h = it.hand, !m.full, h.kind == "plus" || h.on != true { it.btn = h.kind } else { it.btn = nil }
                items.append(it)
            }
        }
        m.of = of
        m.done = done
        m.items = items
        m.more = Swift.max(0, of - items.count)
        m.head = m.full ? m.label("full") : m.label("doneOf").replacingOccurrences(of: "{a}", with: String(done)).replacingOccurrences(of: "{b}", with: String(of))
        m.frac = Double(done) / Double(of)
        m.count = "\(done)/\(of)"
        return m
    }

    /// glTapEntry (src/goals-widget.js): the entry a tap on goal `goal`'s button queues, or nil (no goals for today, the
    /// goal not shown with a button now, the queue full).
    static func tapEntry(_ gs: GoalsSnap?, _ queue: [[String: Any]], now: Date, goal: String) -> [String: Any]? {
        guard let m = build(gs, now: now, shown: GoalsModel.kept, queue: queue), m.message == nil,
              let it = m.items.first(where: { $0.id == goal }), let btn = it.btn else { return nil }
        let delta = btn == "plus" ? Swift.max(1, it.hand?.step ?? 1) : 1
        return [
            "id": UUID().uuidString.lowercased(), "kind": "goal", "goal": goal, "op": btn, "delta": delta,
            "day": keyOf(now), "at": (now.timeIntervalSince1970 * 1000).rounded(), "src": "widget",
        ]
    }

    /// The first goal not done yet (the small widget's line).
    var firstOpen: GoalItem? { items.first { !$0.done } }

    static let placeholder = GoalsModel(message: nil, title: "Goals", items: [
        GoalItem(id: "a", name: "Fajr on time", amt: "", state: "met", frac: 1, line: "Done"),
        GoalItem(id: "b", name: "Istighfār", amt: "40/100", state: "open", frac: 0.4, line: "40 of 100"),
        GoalItem(id: "c", name: "Witr", amt: "", state: "open", frac: 0, line: "Not yet today"),
    ], done: 1, of: 3, more: 0, head: "1 of 3 done", count: "1/3", frac: 1.0 / 3, labels: [:])
}

// MARK: - Timeline

struct GoalsEntry: TimelineEntry {
    let date: Date
    let model: GoalsModel?
    let stale: String
}

struct GoalsProvider: TimelineProvider {
    private func entry(_ now: Date, _ gs: GoalsSnap?, _ queue: [[String: Any]] = GoalsQueue.raw()) -> GoalsEntry {
        GoalsEntry(date: now, model: GoalsModel.build(gs, now: now, queue: queue), stale: GoalsModel.label("stale", gs?.labels))
    }

    func placeholder(in context: Context) -> GoalsEntry { GoalsEntry(date: Date(), model: .placeholder, stale: GoalsModel.label("stale", nil)) }

    func getSnapshot(in context: Context, completion: @escaping (GoalsEntry) -> Void) {
        let e = entry(Date(), GoalsStore.load())
        completion(context.isPreview && e.model == nil ? GoalsEntry(date: e.date, model: .placeholder, stale: e.stale) : e)
    }

    /// One entry now and one just after midnight (the next day's goals, as the app worked them out). The app reloads
    /// every timeline whenever it writes a new snapshot.
    func getTimeline(in context: Context, completion: @escaping (Timeline<GoalsEntry>) -> Void) {
        let gs = GoalsStore.load(), now = Date(), queue = GoalsQueue.raw()
        var entries = [entry(now, gs, queue)]
        let midnight = Calendar.current.startOfDay(for: now.addingTimeInterval(86400)).addingTimeInterval(1)
        entries.append(entry(midnight, gs, queue))
        completion(Timeline(entries: entries, policy: .after(midnight)))
    }
}

// MARK: - Widget

struct ZadGoalsWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "ZadGoals", provider: GoalsProvider()) { entry in
            GoalsWidgetView(entry: entry)
        }
        .configurationDisplayName("Zad · Goals")
        .description("Today’s goals, each with its ring or tick.")
        .supportedFamilies([.systemSmall, .systemMedium])
        .zadContentMarginsDisabled()
    }
}

extension Pal {
    /// The app's goal marks (css/goals.css): the met disc and its tick, the exceeded gold ring, the arc, the track.
    var glMet: Color { dark ? Color(hex: 0xD6B868) : Color(hex: 0x0F3D2E) }
    var glMetInk: Color { dark ? Color(hex: 0x13281F) : Color(hex: 0xE5C55C) }
    var glExRing: Color { dark ? Color(hex: 0xE8D28E) : Color(hex: 0xA9821A) }
    var glArc: Color { dark ? Color(hex: 0x8FB39C) : Color(hex: 0x1B5A43) }
    var glTrack: Color { dark ? Color(hex: 0x3A4C41) : Color(hex: 0xDDD4BE) }
}

struct GoalsWidgetView: View {
    let entry: GoalsEntry
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let pal = Pal(scheme)
        if let m = entry.model {
            switch family {
            case .systemSmall: GoalsSmallView(m: m, pal: pal)
            default: GoalsMediumView(m: m, pal: pal)
            }
        } else {
            StaleView(text: entry.stale, pal: pal)
                .widgetURL(GoalsModel.url)
                .zadWidgetBackground(pal.card)
        }
    }
}

/// A goal's mark: the ring (how far) while not yet met; met a filled disc with a tick; exceeded the same in a gold ring.
struct GoalMark: View {
    let item: GoalItem
    let pal: Pal
    let size: CGFloat

    var body: some View {
        ZStack {
            if item.state == "ex" {
                Circle().stroke(pal.glExRing, lineWidth: max(1.4, size / 14))
                Circle().fill(pal.glMet).padding(size * 0.16)
                Tick().stroke(pal.glMetInk, style: StrokeStyle(lineWidth: max(1.4, size / 13), lineCap: .round, lineJoin: .round)).padding(size * 0.34)
            } else if item.done {
                Circle().fill(pal.glMet)
                Tick().stroke(pal.glMetInk, style: StrokeStyle(lineWidth: max(1.6, size / 11), lineCap: .round, lineJoin: .round)).padding(size * 0.28)
            } else {
                GoalRing(frac: item.frac ?? 0, pal: pal, width: max(2, size / 9))
            }
        }
        .frame(width: size, height: size)
    }
}

struct GoalRing: View {
    let frac: Double
    let pal: Pal
    let width: CGFloat
    var body: some View {
        ZStack {
            Circle().stroke(pal.glTrack, lineWidth: width)
            Circle().trim(from: 0, to: CGFloat(max(0, min(1, frac))))
                .stroke(pal.glArc, style: StrokeStyle(lineWidth: width, lineCap: .round))
                .rotationEffect(.degrees(-90))
        }
        .padding(width / 2)
    }
}

struct Tick: Shape {
    func path(in r: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: r.minX, y: r.midY + r.height * 0.05))
        p.addLine(to: CGPoint(x: r.minX + r.width * 0.36, y: r.maxY - r.height * 0.12))
        p.addLine(to: CGPoint(x: r.maxX, y: r.minY + r.height * 0.12))
        return p
    }
}

struct GoalRow: View {
    let item: GoalItem
    let pal: Pal
    var body: some View {
        HStack(spacing: 6) {
            Link(destination: GoalsModel.goalURL(item.id)) {
                HStack(spacing: 7) {
                    GoalMark(item: item, pal: pal, size: 18)
                    Text(item.name).font(Z.sans(13)).foregroundColor(pal.ink).lineLimit(1)
                    Spacer(minLength: 2)
                    if let a = item.amt, !a.isEmpty { Text(a).font(Z.sans(12)).foregroundColor(pal.ink2).lineLimit(1) }
                }
                .frame(maxHeight: .infinity)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(item.line.map { $0.isEmpty ? item.name : "\(item.name): \($0)" } ?? item.name)
            if let btn = item.btn, let h = item.hand {
                GoalButton(goal: item.id, label: h.lbl ?? (btn == "tick" ? "✓" : "+1"), a11y: h.aria ?? "", tick: btn == "tick", pal: pal)
            }
        }
    }
}

/// The +1 / ✓ on a goal entered by hand: an App Intent on iOS 17+ (queued without opening Zad); none before (the row
/// opens the goal). The prayer widgets' secondary button colours (Android zw_gl_btn_bg: zw_btn2).
struct GoalButton: View {
    let goal: String
    let label: String
    let a11y: String
    let tick: Bool
    let pal: Pal

    var body: some View {
        if #available(iOS 17.0, *) {
            Button(intent: GoalPlusIntent(goal: goal)) {
                Group {
                    if tick {
                        Image(systemName: "checkmark").font(.system(size: 11, weight: .bold))
                    } else {
                        Text(label).font(Z.sans(12, .bold)).lineLimit(1)
                    }
                }
                .foregroundColor(pal.secondaryInk)
                .padding(.horizontal, 7)
                .frame(minWidth: 30, minHeight: 22)
                .background(RoundedRectangle(cornerRadius: 11).fill(pal.secondaryBg))
            }
            .buttonStyle(.plain)
            .accessibilityLabel(Text(a11y.isEmpty ? label : a11y))
        } else {
            EmptyView()
        }
    }
}

/// Medium: "Goals · 2 of 5 done", then up to six goals in two columns (one column for three or fewer). A goal entered
/// by hand (its +1 / ✓) keeps one column too, so no name is cut beside a button: the first three show and the rest are
/// "+N more" (Android GoalsUpdater.renderMedium the same).
struct GoalsMediumView: View {
    let m: GoalsModel
    let pal: Pal

    private var oneColumn: Bool { m.items.count <= 3 || m.items.contains { $0.hand != nil } }
    private var shown: [GoalItem] { oneColumn ? Array(m.items.prefix(3)) : m.items }
    private var more: Int { m.more + (m.items.count - shown.count) }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text(m.title).font(Z.serif(17)).foregroundColor(pal.ink)
                Spacer(minLength: 6)
                if m.message == nil {
                    Text(more > 0 ? "\(m.head) · \(m.label("more").replacingOccurrences(of: "{n}", with: String(more)))" : m.head)
                        .font(Z.sans(12)).foregroundColor(pal.ink2).lineLimit(1)
                }
            }
            if let msg = m.message {
                Spacer(minLength: 0)
                Text(msg).font(Z.sans(14)).foregroundColor(pal.ink2).lineLimit(2)
                Spacer(minLength: 0)
            } else {
                let left = Array(shown.prefix(3)), right = Array(shown.dropFirst(3))
                HStack(alignment: .top, spacing: 14) {
                    column(left)
                    if !right.isEmpty { column(right) }
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(.horizontal, 15).padding(.vertical, 13)
        .widgetURL(GoalsModel.url)
        .zadWidgetBackground(pal.card)
    }

    private func column(_ list: [GoalItem]) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(0..<3, id: \.self) { i in
                if i < list.count { GoalRow(item: list[i], pal: pal) } else { Color.clear.frame(maxHeight: .infinity) }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// Small: "Goals", the day's ring with "2/5", and the first goal not yet done ("5 of 5 done" once all are).
struct GoalsSmallView: View {
    let m: GoalsModel
    let pal: Pal

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(m.title).font(Z.serif(15)).foregroundColor(pal.ink)
            if let msg = m.message {
                Spacer(minLength: 0)
                Text(msg).font(Z.sans(13)).foregroundColor(pal.ink2).lineLimit(3)
                Spacer(minLength: 0)
            } else {
                HStack {
                    Spacer(minLength: 0)
                    ZStack {
                        GoalRing(frac: m.frac, pal: pal, width: 6)
                        Text(m.count).font(Z.serif(20)).foregroundColor(pal.ink).minimumScaleFactor(0.6)
                    }
                    .frame(width: 74, height: 74)
                    Spacer(minLength: 0)
                }
                Spacer(minLength: 0)
                Text(m.done < m.of ? (m.firstOpen?.name ?? m.head) : m.head)
                    .font(Z.sans(12)).foregroundColor(pal.ink2).lineLimit(1).frame(maxWidth: .infinity)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(12)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(m.message.map { "\(m.title). \($0)" } ?? "\(m.title). \(m.head)")
        .widgetURL(GoalsModel.url)
        .zadWidgetBackground(pal.card)
    }
}
