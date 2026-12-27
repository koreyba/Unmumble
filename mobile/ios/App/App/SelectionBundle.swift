import Foundation
import CryptoKit

// The extension cannot read the app's private Live Update directory. Share only the
// confirmed popup and its digest together, never the main app's session or other files.
struct SelectionBundle: Codable {
    let data: Data
    let digest: String
    let build: String

    private static let currentBuild = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? ""
    private static var file: URL? {
        let group = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.online.unmumble.app")
        return group?.appendingPathComponent("Library/Caches/unmumble-selection.json")
    }

    var html: String? {
        guard build == Self.currentBuild, !data.isEmpty, data.count <= 512 * 1024,
              Data(SHA256.hash(data: data)).base64EncodedString() == digest else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func activate(base: URL?, digest: String) throws {
        guard let file = file else { throw CocoaError(.fileNoSuchFile) }
        guard let base = base, !digest.isEmpty,
              base.lastPathComponent.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil,
              let data = try? Data(contentsOf: base.appendingPathComponent("selection.html")) else {
            try? FileManager.default.removeItem(at: file)
            return
        }
        let popup = SelectionBundle(data: data, digest: digest, build: currentBuild)
        guard popup.html != nil else {
            try? FileManager.default.removeItem(at: file)
            throw CocoaError(.fileReadCorruptFile)
        }
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONEncoder().encode(popup).write(to: file, options: .atomic)
    }

    static func read() -> String? {
        guard let file = file, let bytes = try? Data(contentsOf: file) else { return nil }
        return (try? JSONDecoder().decode(Self.self, from: bytes))?.html
    }
}
