// Small snapshots of pages for the start page's Recently viewed cards: taken when a page finishes loading, 360 px
// wide, kept in Caches (thrown away by the system when it needs room). Nothing leaves the device.
import SwiftUI
import WebKit
import CryptoKit

@MainActor
enum Thumbs {
    static let dir: URL = {
        let d = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("starfield-thumbs", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }()
    static func file(_ u: URL) -> URL {
        let h = SHA256.hash(data: Data(u.absoluteString.utf8)).prefix(10).map { String(format: "%02x", $0) }.joined()
        return dir.appendingPathComponent("\(h).jpg")
    }
    static func take(_ w: WKWebView, for u: URL) {
        let cfg = WKSnapshotConfiguration()
        cfg.snapshotWidth = 360
        cfg.afterScreenUpdates = false
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
            guard w.url == u, w.bounds.width > 50 else { return }
            w.takeSnapshot(with: cfg) { img, _ in
                guard let img else { return }
                #if os(macOS)
                guard let tiff = img.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff), let d = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.7]) else { return }
                #else
                guard let d = img.jpegData(compressionQuality: 0.7) else { return }
                #endif
                try? d.write(to: file(u), options: .atomic)
            }
        }
    }
    static func image(_ u: URL) -> Image? {
        let f = file(u)
        #if os(macOS)
        return NSImage(contentsOf: f).map { Image(nsImage: $0) }
        #else
        return UIImage(contentsOfFile: f.path).map { Image(uiImage: $0) }
        #endif
    }
}
