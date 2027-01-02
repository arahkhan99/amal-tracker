import WidgetKit
import SwiftUI
import AppIntents
import UserNotifications

// Zad widgets: home screen small / medium / large with one-tap logging (App Intents, iOS 17+; on iOS 16 a
// tap opens the log sheet), lock-screen inline / circular / rectangular, and the iOS 18 Control.
// The tasbīḥ +1 widgets (small, medium) are in TasbihWidget.swift and TasbihModel.swift; the Goals widget (small,
// medium, read-only) in GoalsWidget.swift.
// Designs: design-review/mockups2/redesign/widgets (colours: final/og, variant A "OG Calm").
// Data: the snapshot the app writes to the App Group, with the pending-log queue laid over it (WidgetModel.swift).
// Setup: docs/build/widgets.md. The code compiles for an iOS 16 deployment target; iOS 17/18 APIs are guarded.

@main
struct ZadWidgetBundle: WidgetBundle {
    var body: some Widget {
        ZadHomeWidget()
        ZadLockWidget()
        ZadTasbihWidget() // TasbihWidget.swift: the tasbīḥ +1 (small, medium)
        ZadGoalsWidget() // GoalsWidget.swift: today's goals, +1 / ✓ on goals entered by hand (small, medium)
        if #available(iOS 18.0, *) {
            ZadLogControl()
        }
    }
}

// MARK: - Timeline

struct ZadEntry: TimelineEntry {
    let date: Date
    let model: WidgetModel?
    let staleLabel: String
}

struct ZadProvider: TimelineProvider {
    /// Per-minute entries cover this far ahead; then the timeline ends and WidgetKit asks for a new one.
    static let minuteHorizon: TimeInterval = 3 * 3600
    static let maxEntries = 400
    /// The lock-screen widgets: an excused day shows as Show times only would (WidgetModel.buildLock).
    var lock = false

    private func model(_ snap: Snapshot?, _ pending: [PendingLog], _ now: Date) -> WidgetModel? {
        lock ? WidgetModel.buildLock(snap, pending: pending, now: now) : WidgetModel.build(snap, pending: pending, now: now)
    }

    func placeholder(in context: Context) -> ZadEntry {
        ZadEntry(date: Date(), model: .placeholder, staleLabel: WidgetModel.label("stale", [:]))
    }

    func getSnapshot(in context: Context, completion: @escaping (ZadEntry) -> Void) {
        let now = Date()
        let snap = SnapshotStore.load()
        let model = self.model(snap, PendingStore.load(), now)
        completion(ZadEntry(date: now, model: context.isPreview ? (model ?? .placeholder) : model,
                            staleLabel: WidgetModel.label("stale", snap?.labels ?? [:])))
    }

    /// One entry now, then one each time the minutes on the countdown change (for the next three hours) and
    /// one just after each boundary (a prayer starts or its window ends, sunrise, the middle of the night,
    /// midnight). Every entry recomputes the model from the same snapshot and queue, so the focus prayer
    /// moves on by itself. The app and the log intents reload the timelines whenever the data changes.
    /// The Control has no timeline (iOS asks its ControlValueProvider again only when something reloads it), so it
    /// would keep "Log ʿAsr · on time" after ʿAsr ended: each new timeline reloads it, and the timeline is asked for
    /// again just after the next boundary (below), so with a Zad widget on the phone it follows the prayer times.
    func getTimeline(in context: Context, completion: @escaping (Timeline<ZadEntry>) -> Void) {
        if #available(iOS 18.0, *) {
            ControlCenter.shared.reloadAllControls()
        }
        let snap = SnapshotStore.load()
        let pending = PendingStore.load()
        let stale = WidgetModel.label("stale", snap?.labels ?? [:])
        let now = Date()
        guard var model = self.model(snap, pending, now) else {
            let entry = ZadEntry(date: now, model: nil, staleLabel: stale)
            completion(Timeline(entries: [entry], policy: .after(now.addingTimeInterval(3600))))
            return
        }
        var entries = [ZadEntry(date: now, model: model, staleLabel: stale)]
        let horizon = now.addingTimeInterval(ZadProvider.minuteHorizon)
        let firstBoundary = model.nextChange
        var t = now
        while entries.count < ZadProvider.maxEntries {
            var candidates: [Date] = []
            if let b = model.nextChange { candidates.append(b.addingTimeInterval(1)) } // just after the boundary
            if let tick = model.nextMinuteTick(after: t) { candidates.append(tick) }
            guard let d = candidates.min(), d > t, d <= horizon else { break }
            guard let m = self.model(snap, pending, d) else {
                entries.append(ZadEntry(date: d, model: nil, staleLabel: stale))
                break
            }
            entries.append(ZadEntry(date: d, model: m, staleLabel: stale))
            t = d
            model = m
        }
        // Ask again at the horizon (not .atEnd: a short timeline would otherwise reload straight away), or just after the
        // next boundary when that comes first (for the Control, above; about eight more reloads a day, within budget)
        var reloadAt = horizon
        if let b = firstBoundary, b.addingTimeInterval(1) < reloadAt { reloadAt = b.addingTimeInterval(1) }
        completion(Timeline(entries: entries, policy: .after(reloadAt)))
    }
}

// MARK: - Palette (OG Calm, variant A: design-review/mockups2/redesign/final/og/NOTES.md)

extension Color {
    init(hex: UInt32, alpha: Double = 1) {
        self.init(.sRGB, red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255, opacity: alpha)
    }
}

struct Pal {
    let dark: Bool
    init(_ scheme: ColorScheme) { dark = scheme == .dark }

    var card: Color { dark ? Color(hex: 0x1F2D26) : Color(hex: 0xFFFDF8) }
    var ink: Color { dark ? Color(hex: 0xEEE8D8) : Color(hex: 0x17231E) }
    var ink2: Color { dark ? Color(hex: 0xB3BDB2) : Color(hex: 0x56625B) }
    var line: Color { dark ? Color(hex: 0x2F4036) : Color(hex: 0xEAE1CC) }
    var ring: Color { dark ? Color(hex: 0x56665E) : Color(hex: 0xB9B1A0) }
    /// Primary button: forest with a honey label (light); muted honey with a forest label (dark).
    var primaryBg: Color { dark ? Color(hex: 0xD6B868) : Color(hex: 0x0F3D2E) }
    var primaryInk: Color { dark ? Color(hex: 0x13281F) : Color(hex: 0xE5C55C) }
    /// Secondary button: soft green tint with a forest label (light); deep green with a honey label (dark).
    var secondaryBg: Color { dark ? Color(hex: 0x2B3A2C) : Color(hex: 0xE3EBE0) }
    var secondaryInk: Color { dark ? Color(hex: 0xD6B868) : Color(hex: 0x0F3D2E) }
    /// The gold "now" mark (never text on a light background).
    var nowDot: Color { dark ? Color(hex: 0xE0BE62) : Color(hex: 0xA9821A) }
    var moss: Color { dark ? Color(hex: 0x8FB39C) : Color(hex: 0x1B5A43) }
    var ontime: Color { dark ? Color(hex: 0x8FB39C) : Color(hex: 0x5E9C7C) }
    var madeup: Color { dark ? Color(hex: 0x9DB6CE) : Color(hex: 0x4F6D8A) }
    var missed: Color { dark ? Color(hex: 0xD0624B) : Color(hex: 0x9E3F2C) }
    var excused: Color { Color(hex: 0x8E9C94) }
    /// The outline of a sunnah chip not ticked yet (Android zw_chip_line).
    var chipLine: Color { dark ? Color(hex: 0x3E5246) : Color(hex: 0xD9CDB0) }

    func fill(_ state: String) -> Color {
        switch state {
        case "congregation": return primaryBg
        case "ontime": return ontime
        case "madeup": return madeup
        case "missed": return missed
        default: return excused
        }
    }
}

enum Z {
    static func serif(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { .system(size: size, weight: weight, design: .serif) }
    static func sans(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { .system(size: size, weight: weight) }
}

// MARK: - iOS 16 / 17 helpers

extension View {
    /// containerBackground on iOS 17+; a plain full-size background before that.
    @ViewBuilder
    func zadWidgetBackground(_ color: Color) -> some View {
        if #available(iOS 17.0, *) {
            self.containerBackground(for: .widget) { color }
        } else {
            self.frame(maxWidth: .infinity, maxHeight: .infinity).background(color)
        }
    }

    /// Lock-screen background: the system's translucent disc for the circular widget only.
    @ViewBuilder
    func zadLockBackground(circular: Bool) -> some View {
        if #available(iOS 17.0, *) {
            self.containerBackground(for: .widget) {
                if circular { AccessoryWidgetBackground() } else { Color.clear }
            }
        } else if circular {
            ZStack {
                AccessoryWidgetBackground()
                self
            }
        } else {
            self
        }
    }
}

extension WidgetConfiguration {
    /// contentMarginsDisabled() on iOS 17+ (iOS 16 has no system margins). The views pad themselves.
    func zadContentMarginsDisabled() -> some WidgetConfiguration {
        if #available(iOS 17.0, *) {
            return self.contentMarginsDisabled()
        } else {
            return self
        }
    }
}

// MARK: - Actions: ZadActions is in ZadActions.swift (compiled into the app too, for Siri: App/ZadVoice.swift)

/// A button in a home-screen widget: logs `status` for the focus prayer.
@available(iOS 17.0, *)
struct LogPrayerIntent: AppIntent {
    static let title: LocalizedStringResource = "Log prayer"
    static let isDiscoverable: Bool = false
    static let openAppWhenRun: Bool = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

    @Parameter(title: "Date") var date: String
    @Parameter(title: "Prayer") var prayer: String
    @Parameter(title: "Status") var status: String
    @Parameter(title: "Source") var source: String

    init() {}

    init(date: String, prayer: String, status: String, source: String) {
        self.date = date
        self.prayer = prayer
        self.status = status
        self.source = source
    }

    func perform() async throws -> some IntentResult {
        await ZadActions.log(date: date, prayer: prayer, status: status, src: source)
        return .result()
    }
}

/// A sunnah chip in a home-screen widget: ticks it (on) or clears it (ZadActions.toggleChip).
@available(iOS 17.0, *)
struct ToggleSunnahIntent: AppIntent {
    static let title: LocalizedStringResource = "Log sunnah"
    static let isDiscoverable: Bool = false
    static let openAppWhenRun: Bool = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

    @Parameter(title: "Date") var date: String
    @Parameter(title: "Prayer") var prayer: String
    @Parameter(title: "Chip") var chip: String
    @Parameter(title: "On") var on: Bool

    init() {}

    init(date: String, prayer: String, chip: String, on: Bool) {
        self.date = date
        self.prayer = prayer
        self.chip = chip
        self.on = on
    }

    func perform() async throws -> some IntentResult {
        ZadActions.toggleChip(date: date, prayer: prayer, chip: chip, on: on)
        return .result()
    }
}

/// The Control's action: log the prayer whose time is in now as On time (on Jumuʿah: in congregation; nothing when
/// none is open).
@available(iOS 17.0, *)
struct LogNowIntent: AppIntent {
    static let title: LocalizedStringResource = "Log the current prayer on time"
    static let isDiscoverable: Bool = false
    static let openAppWhenRun: Bool = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

    init() {}

    func perform() async throws -> some IntentResult {
        await ZadActions.logCurrentOnTime(src: "control")
        return .result()
    }
}

// MARK: - Shared pieces

/// A one-tap log button for the focus prayer: an App Intent on iOS 17+, a link to its log sheet before that.
struct LogButton<Content: View>: View {
    let m: WidgetModel
    let status: String // congregation | ontime | remember
    let content: Content

    init(m: WidgetModel, status: String, @ViewBuilder content: () -> Content) {
        self.m = m
        self.status = status
        self.content = content()
    }

    var body: some View {
        if #available(iOS 17.0, *) {
            Button(intent: LogPrayerIntent(date: m.focusDate, prayer: m.focusP, status: status, source: "widget")) {
                content
            }
            .buttonStyle(.plain)
        } else {
            Link(destination: WidgetModel.logLink(m.focusP, m.focusDate)) { content }
        }
    }
}

struct Pill: View {
    let text: String
    var icon: String? = nil
    let bg: Color
    let fg: Color
    var height: CGFloat = 40
    var size: CGFloat = 15
    var expand: Bool = true

    var body: some View {
        HStack(spacing: 6) {
            if let icon = icon {
                Image(systemName: icon).font(Z.sans(size - 1, .semibold))
            }
            Text(text).font(Z.sans(size, .semibold)).lineLimit(1).minimumScaleFactor(0.7)
        }
        .foregroundColor(fg)
        .padding(.horizontal, expand ? 10 : 12)
        .frame(maxWidth: expand ? .infinity : nil, minHeight: height, maxHeight: height)
        .background(RoundedRectangle(cornerRadius: height * 0.36, style: .continuous).fill(bg))
    }
}

struct NowTag: View {
    let m: WidgetModel
    let pal: Pal
    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(m.isNow ? pal.nowDot : pal.ring).frame(width: 8, height: 8)
            Text(m.label(m.isNow ? "now" : "next")).font(Z.sans(13, .semibold)).foregroundColor(pal.ink2).lineLimit(1)
        }
    }
}

/// The day's five dots (status colours; gold ring = the prayer whose time is in).
struct DayDots: View {
    let m: WidgetModel
    let pal: Pal
    var size: CGFloat = 10

    var body: some View {
        HStack(spacing: 5) {
            ForEach(m.prayers) { x in
                Group {
                    switch x.state {
                    case "now":
                        Circle().strokeBorder(pal.nowDot, lineWidth: 2)
                    case "late":
                        Circle().strokeBorder(pal.ink2, style: StrokeStyle(lineWidth: 1.5, dash: [2, 1.5]))
                    case "upcoming":
                        Circle().strokeBorder(pal.ring, lineWidth: 1.5)
                    default:
                        Circle().fill(pal.fill(x.state))
                    }
                }
                .frame(width: size, height: size)
            }
        }
    }
}

/// The status mark at the start of a large-widget row.
struct RowMark: View {
    let state: String
    let pal: Pal
    var size: CGFloat = 26

    var body: some View {
        ZStack {
            switch state {
            case "congregation": filled(pal.primaryBg, "person.2.fill", pal.primaryInk)
            case "ontime": filled(pal.secondaryBg, "checkmark", pal.moss)
            case "madeup": filled(pal.madeup, "arrow.counterclockwise", .white)
            case "missed": filled(pal.missed, "minus", .white)
            case "excused": filled(pal.excused, "moon.fill", .white)
            case "now": Circle().strokeBorder(pal.nowDot, lineWidth: 2)
            case "late": Circle().strokeBorder(pal.ink2, style: StrokeStyle(lineWidth: 1.5, dash: [3, 2.5]))
            default: Circle().strokeBorder(pal.ring, lineWidth: 1.5)
            }
        }
        .frame(width: size, height: size)
    }

    private func filled(_ bg: Color, _ symbol: String, _ fg: Color) -> some View {
        ZStack {
            Circle().fill(bg)
            Image(systemName: symbol).font(.system(size: size * 0.42, weight: .bold)).foregroundColor(fg)
        }
    }
}

/// The bottom of the small and medium widgets: the buttons, Remembrance, or (nothing to tap) when the next prayer
/// begins / the day's times. After a one-tap log the model has already moved on to the next prayer (no Undo here).
struct ActionArea: View {
    let m: WidgetModel
    let pal: Pal
    let compact: Bool // small widget: one button

    var body: some View {
        switch m.action {
        case .buttons:
            // Jamāʿah · On time (sisters: On time); on Jumuʿah Jumuʿah · Prayed Zuhr; the small one: On time, or on
            // Jumuʿah Jumuʿah (WidgetModel.buttons)
            let btns = m.buttons(jumuah: m.focusJumuah, solo: compact)
            if btns.count == 1, let b = btns.first {
                LogButton(m: m, status: b.status) {
                    Pill(text: b.label, icon: b.status == "congregation" ? "person.2" : "checkmark", bg: pal.primaryBg, fg: pal.primaryInk,
                         height: compact ? 38 : 44)
                }
            } else if btns.count == 2 {
                HStack(spacing: 8) {
                    LogButton(m: m, status: btns[0].status) {
                        Pill(text: btns[0].label, icon: "person.2", bg: pal.primaryBg, fg: pal.primaryInk, height: 44)
                    }
                    LogButton(m: m, status: btns[1].status) {
                        Pill(text: btns[1].label, icon: "checkmark", bg: pal.secondaryBg, fg: pal.secondaryInk, height: 44)
                    }
                }
            }
        case .remembrance:
            LogButton(m: m, status: "remember") {
                Pill(text: m.label(compact ? "remembranceShort" : "remembrance"), icon: "moon", bg: pal.secondaryBg,
                     fg: pal.secondaryInk, height: compact ? 38 : 44, size: compact ? 14 : 15)
            }
        case .idle:
            if m.showTimesOnly {
                if !compact { TimesRow(m: m, pal: pal) }
            } else if !m.isNow && !compact {
                HStack(spacing: 6) {
                    Image(systemName: "clock").font(Z.sans(13, .medium))
                    Text(m.fill("begins", p: m.focusName, t: m.focusTime)).font(Z.sans(14, .medium)).lineLimit(1).minimumScaleFactor(0.7)
                }
                .foregroundColor(pal.ink2)
                .frame(maxWidth: .infinity, minHeight: 44, maxHeight: 44)
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(pal.line, lineWidth: 1))
            }
        }
    }
}

/// The sunnah chips (model.chips) as small ring toggles, as Today's hero shows them: "○ 4 before  ○ 2 after  ○ Witr",
/// the number (or Witr) in bold; a single chip reads "Sunnah · 4 before". A tap ticks or clears it (ToggleSunnahIntent
/// on iOS 17+; before that, a link to the prayer's log sheet). At most three: the nafl extras go first, Witr stays.
struct SunnahChipRow: View {
    let m: WidgetModel
    let pal: Pal
    static let maxChips = 3

    /// The chips to draw (maxChips, dropping nafl from the end first, then others; never Witr).
    static func shown(_ all: [WidgetModel.Chip]) -> [WidgetModel.Chip] {
        var list = all
        while list.count > maxChips, let k = list.lastIndex(where: { $0.nafl && !$0.witr }) { list.remove(at: k) }
        while list.count > maxChips, let k = list.lastIndex(where: { !$0.witr }) { list.remove(at: k) }
        return Array(list.prefix(maxChips))
    }

    var body: some View {
        let list = SunnahChipRow.shown(m.chips)
        let one = list.count == 1 && !list[0].witr
        HStack(spacing: 6) {
            ForEach(list) { c in
                chipButton(c, prefix: one ? "\(m.label("sunnahWord")) · " : "")
            }
            Spacer(minLength: 0)
        }
    }

    @ViewBuilder
    private func chipButton(_ c: WidgetModel.Chip, prefix: String) -> some View {
        let date = m.chipsDate ?? m.date, p = m.chipsP ?? m.focusP
        let a11y = c.witr ? m.label(c.done ? "witrOn" : "witrOff")
                          : m.fill(c.done ? "chipOn" : "chipOff", p: m.chipsName ?? p, text: c.label)
        if #available(iOS 17.0, *) {
            Button(intent: ToggleSunnahIntent(date: date, prayer: p, chip: c.id, on: !c.done)) {
                chipLook(c, prefix: prefix)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(Text(a11y))
        } else {
            Link(destination: WidgetModel.logLink(p, date)) { chipLook(c, prefix: prefix) }
                .accessibilityLabel(Text(a11y))
        }
    }

    /// "4 before" with the number in bold (Witr all bold), after an optional plain prefix.
    private func chipText(_ c: WidgetModel.Chip, prefix: String) -> Text {
        let digits = String(c.label.prefix(while: { $0.isNumber }))
        let bold = c.witr || digits.isEmpty ? c.label : digits
        let rest = c.witr || digits.isEmpty ? "" : String(c.label.dropFirst(digits.count))
        return Text(prefix).font(Z.sans(13)) + Text(bold).font(Z.sans(13, .bold)) + Text(rest).font(Z.sans(13))
    }

    private func chipLook(_ c: WidgetModel.Chip, prefix: String) -> some View {
        HStack(spacing: 5) {
            ZStack {
                if c.done {
                    Circle().fill(pal.primaryBg)
                    Image(systemName: "checkmark").font(.system(size: 8, weight: .bold)).foregroundColor(pal.primaryInk)
                } else {
                    Circle().strokeBorder(pal.ink2, lineWidth: 1.6)
                }
            }
            .frame(width: 15, height: 15)
            chipText(c, prefix: prefix).foregroundColor(c.done ? pal.secondaryInk : pal.ink2)
                .lineLimit(1).minimumScaleFactor(0.75)
        }
        .padding(.leading, 6)
        .padding(.trailing, 10)
        .frame(height: 28)
        .background(
            ZStack {
                if c.done {
                    Capsule().fill(pal.secondaryBg)
                } else {
                    Capsule().strokeBorder(pal.chipLine, lineWidth: 1)
                }
            }
        )
    }
}

/// Show times only: the day's five times (no statuses).
struct TimesRow: View {
    let m: WidgetModel
    let pal: Pal

    var body: some View {
        VStack(spacing: 8) {
            Rectangle().fill(pal.line).frame(height: 1)
            HStack(alignment: .top, spacing: 4) {
                ForEach(m.prayers) { x in
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 3) {
                            if x.focus && m.isNow {
                                Circle().fill(pal.nowDot).frame(width: 6, height: 6)
                            }
                            Text(x.name).font(Z.sans(12)).foregroundColor(pal.ink2).lineLimit(1).minimumScaleFactor(0.7)
                        }
                        Text(WidgetModel.fmtTime(x.time)).font(Z.sans(15, .semibold)).foregroundColor(pal.ink)
                            .lineLimit(1).minimumScaleFactor(0.6)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
    }
}

struct StaleView: View {
    let text: String
    let pal: Pal
    var body: some View {
        Text(text).font(Z.serif(16)).foregroundColor(pal.ink).multilineTextAlignment(.center).padding()
    }
}

// MARK: - Home screen

struct ZadHomeWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "ZadHome", provider: ZadProvider()) { entry in
            ZadHomeView(entry: entry)
        }
        .configurationDisplayName("Zad")
        .description("The prayer whose time is in, with one-tap logging.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
        .zadContentMarginsDisabled()
    }
}

struct ZadHomeView: View {
    let entry: ZadEntry
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let pal = Pal(scheme)
        if let m = entry.model {
            switch family {
            case .systemSmall: SmallView(m: m, now: entry.date, pal: pal)
            case .systemMedium: MediumView(m: m, now: entry.date, pal: pal)
            default: LargeView(m: m, now: entry.date, pal: pal)
            }
        } else {
            StaleView(text: entry.staleLabel, pal: pal)
                .widgetURL(WidgetModel.openURL("home"))
                .zadWidgetBackground(pal.card)
        }
    }
}

/// Small: the current prayer, its countdown and one On time button (or, before it begins, when it begins).
struct SmallView: View {
    let m: WidgetModel
    let now: Date
    let pal: Pal

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            NowTag(m: m, pal: pal)
            Text(m.focusName).font(Z.serif(30)).foregroundColor(pal.ink).lineLimit(1).minimumScaleFactor(0.6)
            if m.isNow {
                Text(m.countdownLong(at: now)).font(Z.sans(20, .semibold)).foregroundColor(pal.ink)
                    .lineLimit(1).minimumScaleFactor(0.7)
                Text(m.countdownSub).font(Z.sans(12)).foregroundColor(pal.ink2).lineLimit(1).minimumScaleFactor(0.7)
            } else {
                Text(m.fill("beginsShort", t: m.focusTime)).font(Z.sans(18, .semibold)).foregroundColor(pal.ink)
                    .lineLimit(1).minimumScaleFactor(0.7)
                Text("\(m.label("in")) \(m.countdownLong(at: now))").font(Z.sans(12)).foregroundColor(pal.ink2)
                    .lineLimit(1).minimumScaleFactor(0.7)
            }
            Spacer(minLength: 4)
            if m.action != .idle {
                ActionArea(m: m, pal: pal, compact: true)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(16)
        .widgetURL(m.logURL)
        .zadWidgetBackground(pal.card)
    }
}

/// Medium: the current prayer and countdown, the buttons (brothers: Congregation, On time; sisters: On time)
/// and the day's five dots.
struct MediumView: View {
    let m: WidgetModel
    let now: Date
    let pal: Pal

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                NowTag(m: m, pal: pal)
                Spacer(minLength: 4)
                if !m.showTimesOnly && !m.excusedToday {
                    DayDots(m: m, pal: pal)
                }
            }
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(m.focusName).font(Z.serif(34)).foregroundColor(pal.ink).lineLimit(1).minimumScaleFactor(0.6)
                Spacer(minLength: 4)
                VStack(alignment: .trailing, spacing: 1) {
                    Text(m.countdownLong(at: now)).font(Z.sans(22, .semibold)).foregroundColor(pal.ink)
                        .lineLimit(1).minimumScaleFactor(0.7)
                    Text(m.countdownSub).font(Z.sans(12)).foregroundColor(pal.ink2).lineLimit(1).minimumScaleFactor(0.7)
                }
            }
            Spacer(minLength: 6)
            ActionArea(m: m, pal: pal, compact: false)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(16)
        .widgetURL(m.logURL)
        .zadWidgetBackground(pal.card)
    }
}

/// Large: the header, then the day's five prayers. The open one has its buttons (and its sunnah chips under it);
/// logged ones say how. The medium has no chips: its name, countdown and buttons already fill its height.
struct LargeView: View {
    let m: WidgetModel
    let now: Date
    let pal: Pal

    /// The chips belong to a day other than today's rows (last night's ʿIshāʾ, after midnight).
    private var chipsOffList: Bool { !m.chips.isEmpty && m.chipsDate != m.date }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 2) {
                    NowTag(m: m, pal: pal)
                    Text(m.focusName).font(Z.serif(30)).foregroundColor(pal.ink).lineLimit(1).minimumScaleFactor(0.6)
                }
                Spacer(minLength: 4)
                VStack(alignment: .trailing, spacing: 1) {
                    Text(m.countdownLong(at: now)).font(Z.sans(22, .semibold)).foregroundColor(pal.ink)
                        .lineLimit(1).minimumScaleFactor(0.7)
                    Text(m.countdownSub).font(Z.sans(12)).foregroundColor(pal.ink2).lineLimit(1).minimumScaleFactor(0.7)
                }
            }
            .padding(.bottom, 8)
            // Last night's ʿIshāʾ (before Fajr) isn't one of today's rows: its buttons go under the header
            if m.isNow && m.focusDate != m.date && m.action != .idle {
                ActionArea(m: m, pal: pal, compact: false)
                    .padding(.bottom, 8)
            }
            // Sunnah chips of a prayer that isn't one of today's rows (last night's ʿIshāʾ and its Witr, after midnight)
            if chipsOffList {
                SunnahChipRow(m: m, pal: pal).padding(.bottom, 8)
            }
            ForEach(m.prayers) { x in
                Rectangle().fill(pal.line).frame(height: 1)
                PrayerRow(m: m, x: x, pal: pal, now: now)
                    .frame(maxHeight: .infinity)
                // The open prayer's sunnah chips under its row (indented to the name: mark 26 + spacing 10)
                if !chipsOffList && !m.chips.isEmpty && x.p == m.chipsP {
                    SunnahChipRow(m: m, pal: pal)
                        .padding(.leading, 36)
                        .padding(.bottom, 6)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(16)
        .widgetURL(m.logURL)
        .zadWidgetBackground(pal.card)
    }
}

struct PrayerRow: View {
    let m: WidgetModel
    let x: WidgetModel.Prayer
    let pal: Pal
    let now: Date // the timeline entry's moment

    /// This row is the prayer whose time is in now (it carries the actions).
    private var open: Bool { x.focus && m.isNow }

    /// No status on this row: Show times only, or an excused day's prayer that isn't logged (state "excused"): the row
    /// never says "Excused", as on Android (WidgetRenderer.row hideStatus). The open one keeps its Remembrance button.
    private var hideStatus: Bool { m.showTimesOnly || x.state == "excused" }

    /// Its time hasn't begun (an excused row by its time, as Android's subtitle: it has no "upcoming" state).
    private var notBegun: Bool { x.state == "upcoming" || (x.state == "excused" && x.time > now) }

    private var subtitle: String {
        if m.showTimesOnly { return WidgetModel.fmtTime(x.time) }
        if open { return "\(m.label("until")) \(WidgetModel.fmtTime(x.end ?? m.countdownTo))" }
        if notBegun { return m.fill("beginsShort", t: x.time) }
        return WidgetModel.fmtTime(x.time)
    }

    var body: some View {
        let mark = hideStatus ? (open ? "now" : "upcoming") : x.state
        HStack(spacing: 10) {
            RowMark(state: mark, pal: pal)
            VStack(alignment: .leading, spacing: 1) {
                Text(x.name).font(Z.sans(16, .semibold))
                    .foregroundColor(notBegun && !m.showTimesOnly ? pal.ink2 : pal.ink)
                    .lineLimit(1).minimumScaleFactor(0.7)
                Text(subtitle).font(Z.sans(12)).foregroundColor(pal.ink2).lineLimit(1).minimumScaleFactor(0.7)
            }
            .layoutPriority(1)
            Spacer(minLength: 4)
            if !m.showTimesOnly {
                trailing
            }
        }
    }

    @ViewBuilder
    private var trailing: some View {
        if open && m.action == .buttons {
            // Jamāʿah · On time (sisters: On time); on Jumuʿah Jumuʿah · Prayed Zuhr (WidgetModel.buttons)
            let btns = m.buttons(jumuah: x.jumuah)
            HStack(spacing: 6) {
                ForEach(Array(btns.enumerated()), id: \.offset) { k, b in
                    let first = k == 0
                    LogButton(m: m, status: b.status) {
                        Pill(text: b.label, bg: first ? pal.primaryBg : pal.secondaryBg,
                             fg: first ? pal.primaryInk : pal.secondaryInk, height: 32, size: 14, expand: false)
                    }
                }
            }
        } else if open && m.action == .remembrance {
            LogButton(m: m, status: "remember") {
                Pill(text: m.label("remembranceShort"), icon: "moon", bg: pal.secondaryBg, fg: pal.secondaryInk,
                     height: 32, size: 14, expand: false)
            }
        } else if x.state == "late" {
            Link(destination: WidgetModel.logLink(x.p, m.date)) {
                Text(m.statusLabel(x.state)).font(Z.sans(14)).foregroundColor(pal.ink2).lineLimit(1)
            }
        } else if !hideStatus && x.state != "upcoming" && x.state != "now" {
            Text(m.statusLabel(x.state)).font(Z.sans(14)).foregroundColor(pal.ink2).lineLimit(1).minimumScaleFactor(0.7)
        }
    }
}

// MARK: - Lock screen (monochrome; iOS tints these)

struct ZadLockWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "ZadLock", provider: ZadProvider(lock: true)) { entry in
            ZadLockView(entry: entry)
        }
        .configurationDisplayName("Zad")
        .description("The prayer whose time is in and the time left.")
        .supportedFamilies([.accessoryInline, .accessoryRectangular, .accessoryCircular])
    }
}

struct ZadLockView: View {
    let entry: ZadEntry
    @Environment(\.widgetFamily) private var family

    var body: some View {
        Group {
            if let m = entry.model {
                switch family {
                case .accessoryInline:
                    Label {
                        Text(inline(m))
                    } icon: {
                        Image(systemName: "clock")
                    }
                case .accessoryCircular:
                    Gauge(value: 1 - m.progress(at: entry.date)) {
                        EmptyView()
                    } currentValueLabel: {
                        VStack(spacing: -1) {
                            Text(m.focusName).font(Z.sans(10, .medium)).lineLimit(1).minimumScaleFactor(0.6)
                            Text(m.countdownClock(at: entry.date)).font(Z.sans(16, .bold)).lineLimit(1).minimumScaleFactor(0.6)
                        }
                    }
                    .gaugeStyle(.accessoryCircularCapacity)
                    .widgetAccentable()
                default:
                    LockRect(m: m, now: entry.date)
                }
            } else {
                switch family {
                case .accessoryInline: Text(entry.staleLabel)
                case .accessoryRectangular: Text(entry.staleLabel).font(Z.sans(13, .semibold))
                default: Image(systemName: "moon.fill")
                }
            }
        }
        .widgetURL(entry.model?.logURL ?? WidgetModel.openURL("home"))
        .zadLockBackground(circular: family == .accessoryCircular)
    }

    /// "ʿAsr · 1h 27m left" (now) or "Zuhr · 11:50" (next).
    private func inline(_ m: WidgetModel) -> String {
        m.isNow ? "\(m.focusName) · \(m.countdown(at: entry.date)) \(m.countdownLabel)"
                : "\(m.focusName) · \(WidgetModel.fmtTime(m.focusTime))"
    }
}

/// Rectangular: the current prayer and when it ends, the next prayer, and (only when the lock-screen dots
/// setting is on, and Show times only is off) the day's five dots. Times only by default. Once the open prayer is
/// logged (a tap included) it shows the next prayer. On an excused day the provider gives the Show times only model
/// (WidgetModel.buildLock), so no dots. The dots are privacySensitive: iOS redacts them while the phone is locked and
/// shows them once it is unlocked (Face ID on the lock screen).
struct LockRect: View {
    let m: WidgetModel
    let now: Date

    private var dots: Bool { m.lockDots && !m.showTimesOnly }

    private var line1: String {
        if !m.isNow { return m.fill("begins", p: m.focusName, t: m.focusTime) }
        return "\(m.focusName) · \(m.label("until")) \(WidgetModel.fmtTime(m.countdownTo))"
    }

    private var line2: String {
        if !m.isNow { return "\(m.label("in")) \(m.countdown(at: now))" }
        guard let n = m.upNextName, let t = m.upNextTime else { return "\(m.countdown(at: now)) \(m.countdownLabel)" }
        return "\(m.label("next")) \(n) \(WidgetModel.fmtTime(t))"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(line1).font(Z.sans(15, .bold)).lineLimit(1).minimumScaleFactor(0.7).widgetAccentable()
            Text(line2).font(Z.sans(13)).lineLimit(1).minimumScaleFactor(0.7).opacity(0.8)
            if dots {
                HStack(spacing: 5) {
                    ForEach(m.prayers) { x in
                        Group {
                            if x.isPrayed || x.state == "excused" {
                                Circle().fill(Color.primary)
                            } else if x.state == "now" {
                                Circle().strokeBorder(Color.primary, lineWidth: 2.5)
                            } else {
                                Circle().strokeBorder(Color.primary.opacity(0.7), lineWidth: 1.2)
                            }
                        }
                        .frame(width: 9, height: 9)
                    }
                }
                .padding(.top, 2)
                .widgetAccentable()
                .privacySensitive()
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

// MARK: - iOS 18 Control ("Log ʿAsr · on time")

struct ZadControlValue {
    let title: String
    let symbol: String

    /// What the Control shows now: "Log ʿAsr · on time" when a prayer is open; otherwise (also straight after it
    /// is logged: no "logged ✓" step) when the next one begins, and pressing it then does nothing. An excused day shows
    /// exactly what a logged prayer would (when the next one begins), since the Control is on a locked phone's Control
    /// Centre too and must never tell that the day is excused (privacy audit 24 Dec 2026, C1). With Show times only on,
    /// what is logged isn't shown: "Log ʿAsr · on time" whenever a prayer's time is in, whatever is logged (as the
    /// Android tile); a press still logs only an open prayer. On Jumuʿah it reads "Log Jumuʿah" and logs congregation.
    static func current(now: Date = Date()) -> ZadControlValue {
        let snap = SnapshotStore.load()
        let pending = PendingStore.load()
        guard let m = WidgetModel.build(snap, pending: pending, now: now, respectTimesOnly: false) else {
            return ZadControlValue(title: WidgetModel.label("stale", snap?.labels ?? [:]), symbol: "checkmark")
        }
        if snap?.showTimesOnly == true, let t = WidgetModel.build(snap, pending: pending, now: now), t.isNow {
            return ZadControlValue(title: t.fill(t.focusJumuah ? "logTile" : "logOnTime", p: t.focusName), symbol: "checkmark")
        }
        switch m.action {
        case .buttons:
            return ZadControlValue(title: m.fill(m.focusJumuah ? "logTile" : "logOnTime", p: m.focusName), symbol: "checkmark")
        case .remembrance:
            // As the idle "next" state below: the prayer that begins next
            if let n = m.upNextName, let t = m.upNextTime { return ZadControlValue(title: m.fill("begins", p: n, t: t), symbol: "clock") }
            return ZadControlValue(title: m.label("nothingOpen"), symbol: "clock")
        case .idle:
            if !m.isNow { return ZadControlValue(title: m.fill("begins", p: m.focusName, t: m.focusTime), symbol: "clock") }
            return ZadControlValue(title: m.label("nothingOpen"), symbol: "clock")
        }
    }
}

@available(iOS 18.0, *)
struct ZadControlProvider: ControlValueProvider {
    var previewValue: ZadControlValue { ZadControlValue(title: "Log ʿAsr · on time", symbol: "checkmark") }

    func currentValue() async throws -> ZadControlValue { ZadControlValue.current() }
}

@available(iOS 18.0, *)
struct ZadLogControl: ControlWidget {
    static let kind = "com.zad.app.ZadWidget.LogPrayer"

    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: ZadLogControl.kind, provider: ZadControlProvider()) { value in
            ControlWidgetButton(action: LogNowIntent()) {
                Label(value.title, systemImage: value.symbol)
            }
        }
        .displayName("Log prayer")
        .description("Logs the prayer whose time is in as on time.")
    }
}
