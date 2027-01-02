import UIKit
import Capacitor
import AVFoundation
import MediaPlayer

/// The app's web view controller: Capacitor's, plus the local plugins ZadWidgets, ZadText and ZadVolume.
class ZadBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(ZadWidgetsPlugin())
        bridge?.registerPluginInstance(ZadTextPlugin())
        bridge?.registerPluginInstance(ZadVolumePlugin())
    }
}

/// Count with the volume buttons in the tasbīḥ counter (1 Jan 2027; Android: ZadVolumePlugin.java, the same
/// contract). enable({ on }) while the counter is open; each press of volume up or down sends "press" { dir }.
/// iOS has no key events for the volume buttons, so, the standard way: while enabled, the system volume is watched
/// (AVAudioSession.outputVolume) and put straight back after each press, through a hidden MPVolumeView's slider
/// (which also keeps the system's volume HUD away on most iOS versions).
/// - The held level is the person's volume, kept 1/16 from the ends (at full volume a press up would change nothing
///   and so couldn't be seen); the person's own volume is put back when it stops.
/// - The audio session: ambient, mixing with others, so music or a podcast from another app keeps playing untouched
///   and the silent switch is respected; it is only made active while enabled, and let go after.
/// - It stops whenever the app stops being active (and starts again on return while still enabled), so nothing of
///   it runs in the background, and it never counts a press made in another app.
/// Kept in this file so it needs no new entry in the Xcode project.
@objc(ZadVolumePlugin)
public class ZadVolumePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ZadVolumePlugin"
    public let jsName = "ZadVolume"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "enable", returnType: CAPPluginReturnPromise)
    ]

    private var wanted = false
    private var running = false
    private var observation: NSKeyValueObservation?
    private var volumeView: MPVolumeView?
    private var held: Float = 0.5
    private var original: Float?
    private var activated = false
    private static let step: Float = 1.0 / 16.0

    override public func load() {
        NotificationCenter.default.addObserver(self, selector: #selector(appActive), name: UIApplication.didBecomeActiveNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(appInactive), name: UIApplication.willResignActiveNotification, object: nil)
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    @objc func enable(_ call: CAPPluginCall) {
        let on = call.getBool("on") ?? false
        DispatchQueue.main.async {
            self.wanted = on
            if on { self.start() } else { self.stop() }
            call.resolve()
        }
    }

    @objc private func appActive() { if wanted { start() } }
    @objc private func appInactive() { stop() }

    private func start() {
        guard !running, UIApplication.shared.applicationState == .active, let root = bridge?.viewController?.view else { return }
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.ambient, options: [.mixWithOthers])
            try session.setActive(true)
            activated = true
        } catch {
            return // no session: the buttons keep setting the volume
        }
        let v = MPVolumeView(frame: CGRect(x: -2000, y: -2000, width: 1, height: 1))
        v.alpha = 0.01
        v.isUserInteractionEnabled = false
        root.addSubview(v)
        volumeView = v
        let now = session.outputVolume
        original = now
        held = min(max(now, ZadVolumePlugin.step), 1 - ZadVolumePlugin.step)
        running = true
        if abs(held - now) > 0.001 { setVolume(held) }
        observation = session.observe(\.outputVolume, options: [.new]) { [weak self] s, change in
            let value = change.newValue ?? s.outputVolume
            DispatchQueue.main.async { self?.changed(value) }
        }
    }

    private func changed(_ value: Float) {
        guard running else { return }
        if abs(value - held) < 0.001 { return } // our own reset landing
        notifyListeners("press", data: ["dir": value > held ? "up" : "down"])
        setVolume(held)
    }

    private func stop() {
        guard running else { return }
        running = false
        observation?.invalidate()
        observation = nil
        if let o = original, abs(AVAudioSession.sharedInstance().outputVolume - o) > 0.001 { setVolume(o) }
        original = nil
        let v = volumeView
        volumeView = nil
        // the slider needs its view a moment longer to apply the last level
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
            v?.removeFromSuperview()
            if self.activated && !self.running {
                try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
                self.activated = false
            }
        }
    }

    private func setVolume(_ value: Float) {
        guard let slider = volumeView?.subviews.compactMap({ $0 as? UISlider }).first else { return }
        slider.value = value
    }
}

/// The phone's text size (Dynamic Type, Settings → Display & Brightness → Text Size, and Larger Text) for
/// Settings → Appearance → Text size → "Match phone" (src/appearance.js).
/// get() → { scale }: the body text size against the standard one (17 pt at "Large"), e.g. 0.82 … 1.35, and more
/// with the accessibility sizes (Zad caps what it uses). WKWebView does not follow Dynamic Type by itself, so the
/// web app applies it (--ui-scale). Kept in this file so it needs no new entry in the Xcode project.
@objc(ZadTextPlugin)
public class ZadTextPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ZadTextPlugin"
    public let jsName = "ZadText"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "get", returnType: CAPPluginReturnPromise)
    ]

    @objc func get(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let body = UIFont.preferredFont(forTextStyle: .body).pointSize
            call.resolve(["scale": Double(body / 17.0)])
        }
    }
}
