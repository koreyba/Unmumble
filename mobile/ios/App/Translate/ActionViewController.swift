import UIKit
import UniformTypeIdentifiers
import WebKit

final class ActionViewController: UIViewController, WKScriptMessageHandler, WKNavigationDelegate {
    private let api = DeviceApi()
    private var popup: WKWebView!
    private var text = ""
    private var account = ""
    private var study = "en"
    private var popupReady = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        preferredContentSize = CGSize(width: 440, height: 420)
        let items = extensionContext?.inputItems as? [NSExtensionItem] ?? []
        let plain = UTType.plainText.identifier
        guard let provider = items.flatMap({ $0.attachments ?? [] }).first(where: {
            $0.hasItemConformingToTypeIdentifier(plain)
        }) else { finish(); return }
        provider.loadItem(forTypeIdentifier: plain, options: nil) { [weak self] value, _ in
            let string = (value as? String) ?? (value as? NSAttributedString)?.string ??
                (value as? Data).flatMap { String(data: $0, encoding: .utf8) }
            DispatchQueue.main.async { self?.show(string ?? "") }
        }
    }

    private func show(_ selection: String) {
        text = selection.utf16.count <= 5000 ? selection : ""
        // Keep this selection, Save and Undo on the same course.
        account = api.token
        study = api.study
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.add(self, name: "selection")
        popup = WKWebView(frame: .zero, configuration: config)
        popup.navigationDelegate = self
        popup.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(popup)
        let area = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            popup.topAnchor.constraint(equalTo: area.topAnchor), popup.bottomAnchor.constraint(equalTo: area.bottomAnchor),
            popup.leadingAnchor.constraint(equalTo: area.leadingAnchor), popup.trailingAnchor.constraint(equalTo: area.trailingAnchor)
        ])
        guard let updated = SelectionBundle.read() else { loadEmbedded(); return }
        popup.loadHTMLString(updated, baseURL: nil)
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
            guard let self = self, !self.popupReady else { return }
            self.loadEmbedded()
        }
    }

    private func loadEmbedded() {
        guard let file = Bundle.main.url(forResource: "selection", withExtension: "html"),
              let html = try? String(contentsOf: file, encoding: .utf8)
        else { finish(); return }
        popup.loadHTMLString(html, baseURL: nil)
    }

    private func finish() {
        popup?.configuration.userContentController.removeScriptMessageHandler(forName: "selection")
        extensionContext?.completeRequest(returningItems: nil)
    }

    func webView(_: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(navigationAction.request.url?.scheme == "about" ? .allow : .cancel)
    }

    func userContentController(_: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let request = message.body as? [String: Any],
              let operation = request["operation"] as? String else { return }
        if operation == "close" { finish(); return }
        if operation == "consent" {
            UserDefaults.standard.set(true, forKey: "selectionConsentV1")
            return
        }
        if operation == "theme" {
            if let theme = request["theme"] as? String, theme == "light" || theme == "dark" {
                UserDefaults.standard.set(theme, forKey: "selectionTheme")
            }
            return
        }
        if operation == "ready" {
            popupReady = true
            let theme = UserDefaults.standard.string(forKey: "selectionTheme") ?? ""
            let approved = UserDefaults.standard.bool(forKey: "selectionConsentV1")
            popup.callAsyncJavaScript("window.showSelection(text, theme, approved, study)",
                                      arguments: ["text": text, "theme": theme, "approved": approved, "study": study],
                                      in: nil, in: .page, completionHandler: nil)
            return
        }
        guard let id = request["id"] as? Int, let input = request["data"] as? [String: Any] else { return }
        Task { @MainActor in
            var result: [String: Any] = ["status": 0]
            if api.token != account { result["status"] = 401 }
            else {
                do { result = try await perform(operation, input) }
                catch { result["status"] = 0 }
            }
            result["id"] = id
            popup.callAsyncJavaScript("window.receiveSelectionResponse(result)", arguments: ["result": result],
                                      in: nil, in: .page, completionHandler: nil)
        }
    }

    private func perform(_ operation: String, _ data: [String: Any]) async throws -> [String: Any] {
        let path: String
        var method = "POST"
        switch operation {
        case "session": path = "/api/session"; method = "GET"
        case "translate": path = "/api/translate"
        case "lookup": path = "/api/phrases/lookup"
        case "save": path = "/api/phrases"
        case "read", "undo":
            guard let id = data["id"] as? String,
                  let encoded = id.addingPercentEncoding(withAllowedCharacters: .alphanumerics)
            else { throw URLError(.badURL) }
            path = "/api/phrases?id=" + encoded
            method = operation == "read" ? "GET" : "DELETE"
        default: throw URLError(.badURL)
        }
        let body = method == "POST" ? try JSONSerialization.data(withJSONObject: data) : nil
        let suffix = study == "en" ? "" : (path.contains("?") ? "&" : "?") + "study=" + study
        return try await api.request(path + suffix, method, body, account: account)
    }
}
