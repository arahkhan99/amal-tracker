import UIKit
import Capacitor

/// The app's web view controller: Capacitor's, plus the local plugins ZadWidgets and ZadText.
class ZadBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(ZadWidgetsPlugin())
        bridge?.registerPluginInstance(ZadTextPlugin())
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

    /// "change" → { scale }: the text size was changed while Zad is open (Control Center's Text Size), so the web
    /// app follows at once instead of at the next return to the front.
    override public func load() {
        NotificationCenter.default.addObserver(self, selector: #selector(sizeChanged), name: UIContentSizeCategory.didChangeNotification, object: nil)
    }

    @objc private func sizeChanged() {
        let body = UIFont.preferredFont(forTextStyle: .body).pointSize
        notifyListeners("change", data: ["scale": Double(body / 17.0)])
    }

    @objc func get(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let body = UIFont.preferredFont(forTextStyle: .body).pointSize
            call.resolve(["scale": Double(body / 17.0)])
        }
    }
}
