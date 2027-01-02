import UIKit
import Capacitor
#if canImport(DeclaredAgeRange)
import DeclaredAgeRange
#endif

/// The app's web view controller: Capacitor's, plus the local plugins ZadWidgets, ZadText and ZadAge.
class ZadBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(ZadWidgetsPlugin())
        bridge?.registerPluginInstance(ZadTextPlugin())
        bridge?.registerPluginInstance(ZadAgePlugin())
    }
}

/// The age range Apple already holds for this person (Declared Age Range), for src/age.js (US app-store age laws; Zad
/// is for 13 and over and asks for no birthday or ID). Mirrors android ZadAgePlugin.java.
/// get() → { platform: "ios", status, lower, upper } or { platform: "ios", error, retry }:
/// - iOS 26.2+ only (isEligibleForAgeFeatures). Earlier: status "unavailable", and nothing is asked, because
///   requestAgeRange there would show Apple's "share your age range?" sheet to everyone.
/// - Not eligible (the person isn't in a region where an age law applies): status "ineligible"; nothing is asked.
/// - Eligible: requestAgeRange(ageGates: 13, 16, 18) (where the law applies the system shares without a sheet):
///   "sharing" with lower / upper (inclusive; lower nil under 13, upper nil at 18+) or "declined".
/// Only the bounds are passed on (not how the age was declared, nor parental controls); src/age.js keeps the bucket.
/// Needs the Declared Age Range capability (App.entitlements com.apple.developer.declared-age-range) and the iOS 26.2
/// SDK (Xcode 26.2+). Kept in this file so it needs no new entry in the Xcode project.
@objc(ZadAgePlugin)
public class ZadAgePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ZadAgePlugin"
    public let jsName = "ZadAge"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "get", returnType: CAPPluginReturnPromise)
    ]

    @objc func get(_ call: CAPPluginCall) {
        #if canImport(DeclaredAgeRange)
        if #available(iOS 26.2, *) {
            Task { @MainActor in
                await self.ask(call)
            }
            return
        }
        #endif
        call.resolve(["platform": "ios", "status": "unavailable"])
    }

    #if canImport(DeclaredAgeRange)
    @available(iOS 26.2, *)
    @MainActor
    private func ask(_ call: CAPPluginCall) async {
        do {
            let eligible = try await AgeRangeService.shared.isEligibleForAgeFeatures
            guard eligible else {
                call.resolve(["platform": "ios", "status": "ineligible"])
                return
            }
            guard let vc = bridge?.viewController else {
                call.resolve(["platform": "ios", "error": "noViewController", "retry": true])
                return
            }
            let response = try await AgeRangeService.shared.requestAgeRange(ageGates: 13, 16, 18, in: vc)
            switch response {
            case .sharing(let range):
                call.resolve([
                    "platform": "ios", "status": "sharing",
                    "lower": range.lowerBound.map { $0 as Any } ?? NSNull(),
                    "upper": range.upperBound.map { $0 as Any } ?? NSNull()
                ])
            case .declinedSharing:
                call.resolve(["platform": "ios", "status": "declined"])
            @unknown default:
                call.resolve(["platform": "ios", "status": "declined"])
            }
        } catch let e as AgeRangeService.Error {
            switch e {
            case .notAvailable:
                call.resolve(["platform": "ios", "error": "notAvailable", "retry": false])
            case .invalidRequest:
                call.resolve(["platform": "ios", "error": "invalidRequest", "retry": false])
            default: // newer cases (iOS 27: network, invalidAccount, declinedOnboarding)
                call.resolve(["platform": "ios", "error": String(describing: e), "retry": true])
            }
        } catch {
            call.resolve(["platform": "ios", "error": String(describing: error), "retry": true])
        }
    }
    #endif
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
