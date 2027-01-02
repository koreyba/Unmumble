import Capacitor
import UIKit

final class MobileViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(UnmumblePlugin())
    }
}

@objc(UnmumblePlugin)
public final class UnmumblePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "UnmumblePlugin"
    public let jsName = "Unmumble"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "supportsDictation", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "request", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setStudy", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "syncSelection", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openLogin", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "exchange", returnType: CAPPluginReturnPromise)
    ]
    private let api = DeviceApi()

    @objc func supportsDictation(_ call: CAPPluginCall) { call.resolve() }

    @objc func setStudy(_ call: CAPPluginCall) {
        do {
            try api.setStudy(call.getString("code") ?? "")
            call.resolve()
        } catch { call.reject("Could not save study language") }
    }

    @objc func syncSelection(_ call: CAPPluginCall) {
        do {
            try SelectionBundle.activate(base: bridge?.config.appLocation, digest: call.getString("digest") ?? "")
            call.resolve()
        } catch { call.reject("Popup update unavailable") }
    }

    @objc func openLogin(_ call: CAPPluginCall) {
        var url = URLComponents(string: DeviceApi.origin + "/mobile/connect")!
        url.queryItems = ["state", "challenge"].map { URLQueryItem(name: $0, value: call.getString($0)) }
        if let study = call.getString("study") {
            url.queryItems?.append(URLQueryItem(name: "study", value: study))
        }
        guard let destination = url.url else { call.reject("Invalid sign-in request"); return }
        DispatchQueue.main.async {
            UIApplication.shared.open(destination) { success in
                if success { call.resolve() } else { call.reject("Could not open browser") }
            }
        }
    }

    @objc func exchange(_ call: CAPPluginCall) {
        guard let code = call.getString("code"), let verifier = call.getString("verifier")
        else { call.reject("Missing sign-in data"); return }
        Task {
            do {
                try await api.exchange(code: code, verifier: verifier)
                call.resolve()
            } catch { call.reject("Could not connect account") }
        }
    }

    @objc func request(_ call: CAPPluginCall) {
        guard let path = call.getString("path"), let method = call.getString("method")
        else { call.reject("Invalid request"); return }
        let body = call.getString("body")?.data(using: .utf8)
        Task {
            do {
                let onLine: ((String) -> Void)? = call.getString("streamId").map { id in
                    { line in self.notifyListeners("chatChunk", data: ["streamId": id, "line": line]) }
                }
                let response = try await api.request(path, method, body, account: api.token, onLine: onLine)
                call.resolve(response)
            } catch { call.reject("Could not reach Unmumble") }
        }
    }
}
