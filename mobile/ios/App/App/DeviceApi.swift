import Foundation
import Security

// Both targets use the same device-only keychain item. Never send the cookie to JavaScript.
final class DeviceApi {
    static let origin = "https://unmumble.online"
    private static let service = "online.unmumble.app.session"
    private static let sessionEndingPaths: Set<String> = ["/api/logout", "/api/delete-account"]
    private var item: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: Self.service,
         kSecAttrAccount as String: "device",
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

    var token: String {
        var query = item
        query[kSecReturnData as String] = true
        var value: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &value) == errSecSuccess,
              let data = value as? Data else { return "" }
        return String(decoding: data, as: UTF8.self)
    }

    // Keep the popup's course on the same item so replacing or deleting a
    // session also resets its language. A legacy session has no attribute.
    var study: String {
        var query = item
        query[kSecReturnAttributes as String] = true
        var value: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &value) == errSecSuccess,
              let attributes = value as? [String: Any],
              let data = attributes[kSecAttrGeneric as String] as? Data else { return "en" }
        return String(decoding: data, as: UTF8.self)
    }

    func setStudy(_ code: String) throws {
        guard code.utf8.count == 2, code.utf8.allSatisfy({ (97...122).contains($0) })
        else { throw URLError(.badURL) }
        guard code != study else { return }
        let attributes = [kSecAttrGeneric as String: Data(code.utf8)]
        let result = SecItemUpdate(item as CFDictionary, attributes as CFDictionary)
        if result != errSecSuccess && result != errSecItemNotFound { throw URLError(.cannotWriteToFile) }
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
        let attrs: [String: Any] = [
            kSecValueData as String: Data(secret.utf8),
            kSecAttrGeneric as String: Data("en".utf8),
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        ]
        let status = SecItemUpdate(item as CFDictionary, attrs as CFDictionary)
        if status == errSecItemNotFound {
            guard SecItemAdd(item.merging(attrs) { _, value in value } as CFDictionary, nil) == errSecSuccess
            else { throw URLError(.cannotWriteToFile) }
        } else if status != errSecSuccess { throw URLError(.cannotWriteToFile) }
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
            SecItemDelete(item as CFDictionary)
        }
        return ["status": response.statusCode, "body": String(decoding: data, as: UTF8.self),
                "contentType": response.value(forHTTPHeaderField: "Content-Type") ?? "application/json"]
    }
}
