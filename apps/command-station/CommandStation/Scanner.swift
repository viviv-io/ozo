// QR scanner (iPhone and iPad; 6 Dec 2026: "I need a qr code scanner in starfield to connect tailnet"): scans a code
// with the camera and opens it in starfield's browser. Made for the tailnet links our pages show as QR codes
// (https://<mac>.<tailnet>.ts.net:<port>/…). https on *.ts.net, or 127.0.0.1, opens directly (and a ts.net name
// also becomes this device's Mac when none is set yet); anything else asks first. The Mac has no scanner.
#if os(iOS)
import SwiftUI
import AVFoundation

enum ScanRule {
    /** Opens without asking: https on a tailnet name, or loopback. */
    static func trusted(_ u: URL) -> Bool {
        guard let h = u.host?.lowercased() else { return false }
        if u.scheme == "https" && h.hasSuffix(".ts.net") { return true }
        return (u.scheme == "http" || u.scheme == "https") && (h == "127.0.0.1" || h == "localhost")
    }
}

struct ScannerSheet: View {
    @EnvironmentObject var station: Station
    @Environment(\.dismiss) private var dismiss
    @State private var status = AVCaptureDevice.authorizationStatus(for: .video)
    @State private var found: String?
    @State private var asking: URL?
    var body: some View {
        NavigationStack {
            ZStack {
                Star.ground.ignoresSafeArea()
                if status == .authorized {
                    ScannerView { code in handle(code) }.ignoresSafeArea()
                    RoundedRectangle(cornerRadius: 24).stroke(Star.ecto, lineWidth: 2).frame(width: 240, height: 240).accessibilityHidden(true)
                } else if status == .notDetermined {
                    ProgressView().task { _ = await AVCaptureDevice.requestAccess(for: .video); status = AVCaptureDevice.authorizationStatus(for: .video) }
                } else {
                    VStack(spacing: 12) {
                        Text("starfield can't use the camera").font(.headline)
                        Text("Allow it in Settings > starfield > Camera to scan the QR codes our pages show.").font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    }.padding(28)
                }
                VStack {
                    Spacer()
                    Text(found ?? "Point at a QR code: tailnet links open here.").font(.callout).padding(12)
                        .background(Capsule().fill(Star.ground.opacity(0.85))).padding(.bottom, 30)
                        .accessibilityAddTraits(.updatesFrequently)
                }
            }
            .navigationTitle("Scan a QR code")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } } }
            .alert("Open this link?", isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }), presenting: asking) { u in
                Button("Open in starfield") { station.show(u, newTab: true); dismiss() }
                Button("Cancel", role: .cancel) { asking = nil }
            } message: { u in Text("It isn't one of your tailnet links:\n\(u.absoluteString)") }
        }
        .preferredColorScheme(.dark)
    }
    private func handle(_ code: String) {
        guard asking == nil else { return }
        found = code
        guard let u = URL(string: code.trimmingCharacters(in: .whitespacesAndNewlines)), let s = u.scheme, ["http", "https"].contains(s), u.host != nil else {
            found = "Not a link: \(code.prefix(60))"; return
        }
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        if ScanRule.trusted(u) {
            if station.host.isEmpty, u.host?.hasSuffix(".ts.net") == true { _ = station.setHost(u.host!) }
            station.show(u, newTab: true)
            dismiss()
        } else { asking = u }
    }
}

/** The camera, reading QR codes. */
struct ScannerView: UIViewControllerRepresentable {
    let onCode: (String) -> Void
    func makeUIViewController(context: Context) -> ScanController { let c = ScanController(); c.onCode = onCode; return c }
    func updateUIViewController(_ c: ScanController, context: Context) {}
}

final class ScanController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    var onCode: ((String) -> Void)?
    private let session = AVCaptureSession()
    private var preview: AVCaptureVideoPreviewLayer?
    private var last: String?
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        guard let cam = AVCaptureDevice.default(for: .video), let input = try? AVCaptureDeviceInput(device: cam), session.canAddInput(input) else { return }
        session.addInput(input)
        let out = AVCaptureMetadataOutput()
        guard session.canAddOutput(out) else { return }
        session.addOutput(out)
        out.setMetadataObjectsDelegate(self, queue: .main)
        out.metadataObjectTypes = [.qr]
        let p = AVCaptureVideoPreviewLayer(session: session)
        p.videoGravity = .resizeAspectFill
        view.layer.addSublayer(p)
        preview = p
    }
    override func viewDidLayoutSubviews() { super.viewDidLayoutSubviews(); preview?.frame = view.bounds }
    override func viewWillAppear(_ animated: Bool) { super.viewWillAppear(animated); let s = session; DispatchQueue.global(qos: .userInitiated).async { s.startRunning() } }
    override func viewWillDisappear(_ animated: Bool) { super.viewWillDisappear(animated); session.stopRunning() }
    func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection) {
        guard let s = (objects.first as? AVMetadataMachineReadableCodeObject)?.stringValue, s != last else { return }
        last = s
        onCode?(s)
    }
}
#endif
