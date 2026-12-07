// Reads the text in each image with Apple's Vision framework (on this Mac, no network).
// Usage: ocr <image>... → one JSON line per image: {"file": ..., "lines": [...]}
import Foundation
import Vision
import AppKit

for path in CommandLine.arguments.dropFirst() {
  var lines: [String] = []
  if let img = NSImage(contentsOfFile: path), let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) {
    let req = VNRecognizeTextRequest()
    req.recognitionLevel = .accurate
    req.usesLanguageCorrection = false
    req.minimumTextHeight = 0.008
    try? VNImageRequestHandler(cgImage: cg, options: [:]).perform([req])
    for o in req.results ?? [] { if let t = o.topCandidates(1).first?.string { lines.append(t) } }
  }
  let obj: [String: Any] = ["file": (path as NSString).lastPathComponent, "lines": lines]
  if let d = try? JSONSerialization.data(withJSONObject: obj), let s = String(data: d, encoding: .utf8) { print(s) }
}
