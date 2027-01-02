import WidgetKit
import SwiftUI

// The Goals widget (1 Jan 2027; read-only): today's goals, each with its ring or met / exceeded tick, on the home screen.
// small = the day's ring "2/5" and the first goal not yet done; medium = up to six goals in two columns with
// "2 of 5 done". Home screen only (no lock-screen kind, so no goal ever shows on the lock screen).
// GoalsModel is a line-by-line port of goalsWidgetModel in src/goals-widget.js (the reference; its header is the
// snapshot.goals format; Android: widget/GoalsModel.java). The app works out each day (today and the next two); the
// widget picks today's, so it turns at midnight. A tap opens Progress → Goals (zad://goals); a goal's row that goal.
// Widget target only (scripts/ios/add-widget-target.rb WIDGET_SOURCES). Uses Pal, Z, StaleView and the background
// helpers from ZadWidget.swift.

// MARK: - Snapshot (snapshot.goals)

struct GoalItem: Decodable {
    let id: String
    let name: String
    let amt: String?
    let state: String?
    let frac: Double?
    let line: String?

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

// MARK: - Model

struct GoalsModel {
    static let shown = 6 // src/goals-widget.js GOALS_SHOWN
    static let url = URL(string: "zad://goals")!
    static func goalURL(_ id: String) -> URL {
        var c = URLComponents(string: "zad://goals")!
        c.queryItems = [URLQueryItem(name: "id", value: id)]
        return c.url ?? url
    }

    static let defaults: [String: String] = [
        "title": "Goals", "doneOf": "{a} of {b} done", "more": "+{n} more", "none": "Nothing due today",
        "empty": "No goals yet", "hidden": "Open Zad to see your goals", "stale": "Open Zad to update",
        "done": "done", "notYet": "not yet",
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
    var labels: [String: String]

    func label(_ k: String) -> String { GoalsModel.label(k, labels) }

    /// Local "YYYY-MM-DD".
    static func keyOf(_ d: Date) -> String {
        let c = Calendar.current.dateComponents([.year, .month, .day], from: d)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    /// Nil when there is no goals part (goals off, Zad not opened since this version) or it doesn't cover today.
    static func build(_ gs: GoalsSnap?, now: Date, shown: Int = GoalsModel.shown) -> GoalsModel? {
        guard let gs = gs, gs.v == 1 else { return nil }
        let labels = gs.labels ?? [:]
        var m = GoalsModel(message: nil, title: label("title", labels), labels: labels)
        if gs.hidden == true { m.message = m.label("hidden"); return m }
        if gs.any != true { m.message = m.label("empty"); return m }
        let today = keyOf(now)
        guard let day = (gs.days ?? []).first(where: { $0.date == today }) else { return nil }
        let of = day.of ?? 0
        if of <= 0 { m.message = m.label("none"); return m }
        m.of = of
        m.done = day.done ?? 0
        m.items = Array((day.items ?? []).prefix(shown))
        m.more = max(0, of - m.items.count)
        m.head = m.label("doneOf").replacingOccurrences(of: "{a}", with: String(m.done)).replacingOccurrences(of: "{b}", with: String(of))
        m.frac = Double(m.done) / Double(of)
        m.count = "\(m.done)/\(of)"
        return m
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
    private func entry(_ now: Date, _ gs: GoalsSnap?) -> GoalsEntry {
        GoalsEntry(date: now, model: GoalsModel.build(gs, now: now), stale: GoalsModel.label("stale", gs?.labels))
    }

    func placeholder(in context: Context) -> GoalsEntry { GoalsEntry(date: Date(), model: .placeholder, stale: GoalsModel.label("stale", nil)) }

    func getSnapshot(in context: Context, completion: @escaping (GoalsEntry) -> Void) {
        let e = entry(Date(), GoalsStore.load())
        completion(context.isPreview && e.model == nil ? GoalsEntry(date: e.date, model: .placeholder, stale: e.stale) : e)
    }

    /// One entry now and one just after midnight (the next day's goals, as the app worked them out). The app reloads
    /// every timeline whenever it writes a new snapshot.
    func getTimeline(in context: Context, completion: @escaping (Timeline<GoalsEntry>) -> Void) {
        let gs = GoalsStore.load(), now = Date()
        var entries = [entry(now, gs)]
        let midnight = Calendar.current.startOfDay(for: now.addingTimeInterval(86400)).addingTimeInterval(1)
        entries.append(entry(midnight, gs))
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
        .description("Today's goals, each with its ring or tick.")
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
    }
}

/// Medium: "Goals · 2 of 5 done", then up to six goals in two columns (one column for three or fewer).
struct GoalsMediumView: View {
    let m: GoalsModel
    let pal: Pal

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text(m.title).font(Z.serif(17)).foregroundColor(pal.ink)
                Spacer(minLength: 6)
                if m.message == nil {
                    Text(m.more > 0 ? "\(m.head) · \(m.label("more").replacingOccurrences(of: "{n}", with: String(m.more)))" : m.head)
                        .font(Z.sans(12)).foregroundColor(pal.ink2).lineLimit(1)
                }
            }
            if let msg = m.message {
                Spacer(minLength: 0)
                Text(msg).font(Z.sans(14)).foregroundColor(pal.ink2).lineLimit(2)
                Spacer(minLength: 0)
            } else {
                let left = Array(m.items.prefix(3)), right = Array(m.items.dropFirst(3))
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
