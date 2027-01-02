import Foundation
import Security

// Both targets use the same device-only keychain group. Never send the cookie to JavaScript.
final class DeviceApi {
    static let origin = "https://unmumble.online"
    private static let service = "online.unmumble.app.session"
    private static let sessionEndingPaths: Set<String> = ["/api/logout", "/api/delete-account"]
    // Keep the existing session identifier. Guest translation needs the course even after logout.
    private enum Entry: String { case device, study }
    private func item(_ entry: Entry) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: Self.service,
         kSecAttrAccount as String: entry.rawValue,
         kSecAttrAccessGroup as String: Bundle.main.object(forInfoDictionaryKey: "SessionGroup") as? String ?? ""]
    }
    private let client: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.timeoutIntervalForRequest = 100
        return URLSession(configuration: config, delegate: RedirectBlocker(), delegateQueue: nil)
    }()

    private final class RedirectBlocker: NSObject, URLSessionTaskDelegate {
        func urlSession(_: URLSession, task _: URLSessionTask, willPerformHTTPRedirection _: HTTPURLResponse,
                        newRequest _: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }

    private func read(_ entry: Entry) -> String? {
        var query = item(entry)
        query[kSecReturnData as String] = true
        var value: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &value) == errSecSuccess,
              let data = value as? Data else { return nil }
        return String(decoding: data, as: UTF8.self)
    }

    private func write(_ value: String, to entry: Entry) throws {
        let query = item(entry)
        let attrs: [String: Any] = [
            kSecValueData as String: Data(value.utf8),
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        ]
        let status = SecItemUpdate(query as CFDictionary, attrs as CFDictionary)
        if status == errSecItemNotFound {
            guard SecItemAdd(query.merging(attrs) { _, value in value } as CFDictionary, nil) == errSecSuccess
            else { throw URLError(.cannotWriteToFile) }
        } else if status != errSecSuccess { throw URLError(.cannotWriteToFile) }
    }

    var token: String { read(.device) ?? "" }
    var study: String { read(.study) ?? "en" }

    func setStudy(_ code: String) throws {
        guard code.utf8.count == 2, code.utf8.allSatisfy({ (97...122).contains($0) })
        else { throw URLError(.badURL) }
        guard code != study else { return }
        try write(code, to: .study)
    }

    func exchange(code: String, verifier: String) async throws {
        let url = URL(string: Self.origin + "/api/mobile/exchange")!
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: ["code": code, "verifier": verifier])
        let (data, response) = try await client.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200,
              let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let secret = json["token"] as? String,
              secret.range(of: "^[A-Za-z0-9_-]{43}$", options: .regularExpression) != nil
        else { throw URLError(.userAuthenticationRequired) }
        try write(secret, to: .device)
    }

    func request(_ path: String, _ method: String, _ body: Data?, account: String,
                 onLine: ((String) -> Void)? = nil) async throws -> [String: Any] {
        guard path.hasPrefix("/api/"), !path.hasPrefix("/api/mobile/"), !path.contains(".."),
              !path.contains("\\"), let url = URL(string: Self.origin + path), url.host == "unmumble.online",
              ["GET", "POST", "PUT", "PATCH", "DELETE"].contains(method) else { throw URLError(.badURL) }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = method
        request.setValue(Self.origin, forHTTPHeaderField: "Origin")
        if !account.isEmpty {
            request.setValue("__Host-unmumble_session=" + account, forHTTPHeaderField: "Cookie")
        }
        if let body = body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = body
        }
        let data: Data
        let raw: URLResponse
        if let onLine, method == "POST", path.range(of: "^/api/ai/chats/[^/?]+/messages$", options: .regularExpression) != nil {
            request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
            let (bytes, result) = try await client.bytes(for: request)
            raw = result
            if let http = result as? HTTPURLResponse, http.statusCode == 200, http.mimeType == "text/event-stream" {
                for try await line in bytes.lines where line.hasPrefix("data:") { onLine(line) }
                return ["status": 200, "contentType": "text/event-stream"]
            }
            var buffer = Data()
            for try await byte in bytes { buffer.append(byte) }
            data = buffer
        } else {
            (data, raw) = try await client.data(for: request)
        }
        guard let response = raw as? HTTPURLResponse, !(300..<400).contains(response.statusCode)
        else { throw URLError(.badServerResponse) }
        if Self.sessionEndingPaths.contains(path),
           method == "POST", response.statusCode == 200, account == token {
            SecItemDelete(item(.device) as CFDictionary)
        }
        return ["status": response.statusCode, "body": String(decoding: data, as: UTF8.self),
                "contentType": response.value(forHTTPHeaderField: "Content-Type") ?? "application/json"]
    }
}
