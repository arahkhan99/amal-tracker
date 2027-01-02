import WidgetKit
import SwiftUI
import AppIntents

// The tasbīh widgets (W4, design-review/mockups2/redesign/tasbih-beads 12-iphone-widgets; hidden names: 11):
// small = the bead ring with the count and a +1; medium = the ring, the dhikr and its place, ⇄, Undo and +1.
// iOS 17+: the buttons are App Intents that count without opening Zad (TasbihActions in TasbihModel.swift queue the
// tap; the app merges it on open). iOS 16: they open the counter (zad://tasbih).
// Registered in ZadWidgetBundle (ZadWidget.swift). Uses Pal, Z and the background helpers from ZadWidget.swift.

// MARK: - Intents

@available(iOS 17.0, *)
struct TasbihPlusIntent: AppIntent {
    static let title: LocalizedStringResource = "Count one"
    static let isDiscoverable: Bool = false
    static let openAppWhenRun: Bool = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

    init() {}

    func perform() async throws -> some IntentResult {
        TasbihActions.plus()
        return .result()
    }
}

@available(iOS 17.0, *)
struct TasbihUndoIntent: AppIntent {
    static let title: LocalizedStringResource = "Undo one"
    static let isDiscoverable: Bool = false
    static let openAppWhenRun: Bool = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

    init() {}

    func perform() async throws -> some IntentResult {
        TasbihActions.undo()
        return .result()
    }
}

@available(iOS 17.0, *)
struct TasbihSwitchIntent: AppIntent {
    static let title: LocalizedStringResource = "Next dhikr"
    static let isDiscoverable: Bool = false
    static let openAppWhenRun: Bool = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

    init() {}

    func perform() async throws -> some IntentResult {
        TasbihActions.next()
        return .result()
    }
}

// MARK: - Timeline

struct TasbihEntry: TimelineEntry {
    let date: Date
    let model: TasbihModel?
    let openLabel: String
}

struct TasbihProvider: TimelineProvider {
    private static let sample = TasbihEntry(date: Date(), model: nil, openLabel: TasbihModel.label("open", nil))

    private func entry(_ now: Date) -> TasbihEntry {
        let tb = TasbihStore.load()
        return TasbihEntry(date: now, model: TasbihModel.build(tb, queue: TasbihQueue.raw(), now: now),
                           openLabel: TasbihModel.label("open", tb))
    }

    func placeholder(in context: Context) -> TasbihEntry { TasbihProvider.sample }

    func getSnapshot(in context: Context, completion: @escaping (TasbihEntry) -> Void) {
        completion(entry(Date()))
    }

    /// One entry now and one when the tasbīh day changes (the Fajr that ends it: the counts start again). The app
    /// and the intents reload the timeline whenever the counts change.
    func getTimeline(in context: Context, completion: @escaping (Timeline<TasbihEntry>) -> Void) {
        let now = Date()
        let first = entry(now)
        var entries = [first]
        var next = now.addingTimeInterval(6 * 3600)
        if let m = first.model, m.until.isFinite {
            let change = Date(timeIntervalSince1970: m.until / 1000 + 1)
            if change > now {
                entries.append(entry(change))
                next = change
            }
        }
        completion(Timeline(entries: entries, policy: .after(next)))
    }
}

// MARK: - Widget

struct ZadTasbihWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: TasbihActions.kind, provider: TasbihProvider()) { entry in
            TasbihWidgetView(entry: entry)
        }
        .configurationDisplayName("Zad · Tasbīh")
        .description("Count with +1 without opening Zad.")
        .supportedFamilies([.systemSmall, .systemMedium])
        .zadContentMarginsDisabled()
    }
}

struct TasbihWidgetView: View {
    let entry: TasbihEntry
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let pal = Pal(scheme)
        if let m = entry.model {
            switch family {
            case .systemSmall: TasbihSmallView(m: m, pal: pal)
            default: TasbihMediumView(m: m, pal: pal)
            }
        } else {
            StaleView(text: entry.openLabel, pal: pal)
                .widgetURL(TasbihActions.url)
                .zadWidgetBackground(pal.card)
        }
    }
}

// MARK: - Pieces

extension Pal {
    /// A counted bead: forest (light), soft green (dark).
    var bead: Color { dark ? Color(hex: 0x8FB39C) : Color(hex: 0x0F3D2E) }
}

/// The bead ring (the counter's simple dots, views/tools/tasbih.js ringSvg "dots"): n beads round a circle, the first
/// at the top, the first `on` filled, the rest outlined; seps: a small marker after those beads (33 and 66 on 100).
struct TbBeads: Shape {
    enum Part { case on, off, sep }
    let ring: TbRing
    let part: Part

    func path(in rect: CGRect) -> Path {
        let size = Double(min(rect.width, rect.height))
        let cx = Double(rect.midX), cy = Double(rect.midY)
        var units: [Double] = [], kinds: [Int] = [] // kind -1: a separator
        for i in 0..<max(1, ring.n) {
            units.append(1); kinds.append(i)
            if ring.seps.contains(i) && i < ring.n - 1 { units.append(0.7); kinds.append(-1) }
        }
        let tot = units.reduce(0, +), k = 360 / tot
        // a small target (a custom 7, or 1) keeps bead-sized beads, as the app's ringSvg does
        let R = size * 0.43, sw = max(1.1, size / 190)
        let br = ring.n < 3 ? size * 0.045 : min(size * 0.045, R * sin(k / 2 * .pi / 180) * 0.74)
        var p = Path()
        var acc = 0.0
        for (j, u) in units.enumerated() {
            let a = (-90 - units[0] / 2 * k + (acc + u / 2) * k) * .pi / 180
            acc += u
            let x = cx + R * cos(a), y = cy + R * sin(a), kind = kinds[j]
            var r = 0.0
            switch part {
            case .sep: if kind < 0 { r = br * 0.62 }
            case .on: if kind >= 0 && kind < ring.on { r = br }
            case .off: if kind >= 0 && kind >= ring.on { r = max(0.5, br - sw / 2) }
            }
            if r > 0 { p.addEllipse(in: CGRect(x: x - r, y: y - r, width: 2 * r, height: 2 * r)) }
        }
        return p
    }
}

struct TbRingView: View {
    let m: TasbihModel
    let pal: Pal
    let size: CGFloat
    let numberSize: CGFloat

    var body: some View {
        let sw = max(1.1, size / 190) * 1.3
        ZStack {
            TbBeads(ring: m.ring, part: .off).stroke(pal.ring, lineWidth: sw)
            TbBeads(ring: m.ring, part: .sep).fill(pal.ring)
            TbBeads(ring: m.ring, part: .on).fill(pal.bead)
            VStack(spacing: 0) {
                Text(TasbihModel.num(m.count)).font(Z.serif(numberSize)).foregroundColor(pal.ink)
                    .lineLimit(1).minimumScaleFactor(0.5)
                Text(m.countLabel).font(Z.sans(max(9, numberSize * 0.36))).foregroundColor(pal.ink2)
                    .lineLimit(1).minimumScaleFactor(0.6)
            }
            .frame(width: size * 0.62)
        }
        .frame(width: size, height: size)
    }
}

/// A widget button: an App Intent on iOS 17+, a link to the counter before that.
struct TbButton<Content: View>: View {
    enum Action { case plus, undo, next }
    let action: Action
    let a11y: String
    let content: Content

    init(_ action: Action, a11y: String, @ViewBuilder content: () -> Content) {
        self.action = action
        self.a11y = a11y
        self.content = content()
    }

    var body: some View {
        Group {
            if #available(iOS 17.0, *) {
                switch action {
                case .plus: Button(intent: TasbihPlusIntent()) { content }.buttonStyle(.plain)
                case .undo: Button(intent: TasbihUndoIntent()) { content }.buttonStyle(.plain)
                case .next: Button(intent: TasbihSwitchIntent()) { content }.buttonStyle(.plain)
                }
            } else {
                Link(destination: TasbihActions.url) { content }
            }
        }
        .accessibilityLabel(Text(a11y))
    }
}

struct TbPlus: View {
    let m: TasbihModel
    let pal: Pal
    let height: CGFloat

    var body: some View {
        if m.full {
            // The queue is full (taps would be refused): +1 opens the counter, and Zad merges the queue on open
            Link(destination: TasbihActions.url) { face }.accessibilityLabel(Text(m.label("full")))
        } else {
            TbButton(.plus, a11y: m.label("countOne")) { face }
        }
    }

    private var face: some View {
        Text(m.label("plus")).font(Z.sans(height * 0.5, .bold)).foregroundColor(pal.primaryInk)
            .frame(maxWidth: .infinity, minHeight: height, maxHeight: height)
            .background(Capsule().fill(pal.primaryBg))
    }
}

// MARK: - Small and medium

/// Small: the dhikr, the ring with the count, and +1.
struct TasbihSmallView: View {
    let m: TasbihModel
    let pal: Pal

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            // full: "Open Zad to keep counting" in place of the dhikr (taps are refused until the app merges the queue)
            Text(m.full ? m.label("full") : m.dhikr).font(Z.serif(16)).foregroundColor(pal.ink).lineLimit(m.full ? 2 : 1).minimumScaleFactor(0.6)
            HStack {
                Spacer(minLength: 0)
                TbRingView(m: m, pal: pal, size: 70, numberSize: 22)
                Spacer(minLength: 0)
            }
            Spacer(minLength: 0)
            TbPlus(m: m, pal: pal, height: 32)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(11)
        .widgetURL(TasbihActions.url)
        .zadWidgetBackground(pal.card)
    }
}

/// Medium: the ring left; the place ("Tasbīh Fātimah · 1 of 3"), the dhikr and ⇄ on the right, Undo and +1 below.
struct TasbihMediumView: View {
    let m: TasbihModel
    let pal: Pal

    var body: some View {
        HStack(spacing: 14) {
            TbRingView(m: m, pal: pal, size: 122, numberSize: 36)
            VStack(alignment: .leading, spacing: 0) {
                HStack(alignment: .top, spacing: 6) {
                    VStack(alignment: .leading, spacing: 2) {
                        if let k = m.full ? m.label("full") : m.kicker { // full: "Open Zad to keep counting"
                            Text(k).font(Z.sans(12, .medium)).foregroundColor(pal.ink2).lineLimit(1).minimumScaleFactor(0.7)
                        }
                        Text(m.dhikr).font(Z.serif(24)).foregroundColor(pal.ink).lineLimit(2).minimumScaleFactor(0.6)
                    }
                    Spacer(minLength: 0)
                    TbButton(.next, a11y: m.label("next")) {
                        Image(systemName: "arrow.left.arrow.right").font(Z.sans(13, .semibold)).foregroundColor(pal.ink2)
                            .frame(width: 32, height: 32)
                            .background(Circle().strokeBorder(pal.line, lineWidth: 1))
                    }
                }
                Spacer(minLength: 6)
                HStack(spacing: 10) {
                    TbButton(.undo, a11y: m.label("undoOne")) {
                        Image(systemName: "arrow.counterclockwise").font(Z.sans(16, .semibold)).foregroundColor(pal.secondaryInk)
                            .frame(width: 44, height: 44)
                            .background(Circle().fill(pal.secondaryBg))
                    }
                    TbPlus(m: m, pal: pal, height: 44)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .padding(14)
        .widgetURL(TasbihActions.url)
        .zadWidgetBackground(pal.card)
    }
}
