import AVFoundation
import CoreMedia
import Foundation
import Network

// Selected and authorized only by the local desktop app. The camera worker
// reads a private, per-listener capability file; no device names leave the Mac.
final class RoomAudio: NSObject, AVCaptureAudioDataOutputSampleBufferDelegate {
    private let queue = DispatchQueue(label: "com.flobama.room-audio")
    private let sampleQueue = DispatchQueue(label: "com.flobama.room-audio.samples")
    private let key = "FloBamaRoomAudioDevice"
    private var listener: NWListener?
    private var client: NWConnection?
    private var session: AVCaptureSession?
    private var sending = false
    private var endpoint: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/FloBama Mac Camera")
            .appendingPathComponent("room-audio-endpoint.json")
    }

    static func inputs() -> [AVCaptureDevice] {
        AVCaptureDevice.devices(for: .audio).filter { $0.isConnected }
    }

    func settings() -> [String: Any] {
        let items = Self.inputs()
        let selected = UserDefaults.standard.string(forKey: key) ?? ""
        let available = items.contains { $0.uniqueID == selected }
        return [
            "ok": true,
            "selected": selected,
            "available": available,
            "permitted": AVCaptureDevice.authorizationStatus(for: .audio) == .authorized,
            "devices": items.map { ["id": $0.uniqueID, "label": $0.localizedName] },
        ]
    }

    func setInput(_ id: String) {
        if id.isEmpty { UserDefaults.standard.removeObject(forKey: key) }
        else { UserDefaults.standard.set(id, forKey: key) }
        refresh()
    }

    func stop() { queue.async { self.reset() } }

    func shutdown() { queue.sync { reset() } }

    func refresh() {
        let id = UserDefaults.standard.string(forKey: key) ?? ""
        queue.async {
            if !id.isEmpty, self.listener != nil, self.listenerDevice == id,
               AVCaptureDevice.authorizationStatus(for: .audio) == .authorized {
                if Self.inputs().contains(where: { $0.uniqueID == id }) { return }
            }
            self.reset()
            guard !id.isEmpty, AVCaptureDevice.authorizationStatus(for: .audio) == .authorized,
                  Self.inputs().contains(where: { $0.uniqueID == id }) else { return }
            self.listen(id: id)
        }
    }

    private var listenerDevice: String?
    private func reset() {
        try? FileManager.default.removeItem(at: endpoint)
        listener?.cancel()
        listener = nil
        listenerDevice = nil
        closeClient()
    }

    private func closeClient() {
        let old = client
        client = nil
        old?.cancel()
        session?.stopRunning()
        session = nil
        sending = false
    }

    private func listen(id: String) {
        let params = NWParameters.tcp
        params.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        guard let server = try? NWListener(using: params) else { return }
        let token = UUID().uuidString + UUID().uuidString
        listener = server
        listenerDevice = id
        server.stateUpdateHandler = { [weak self, weak server] state in
            guard let self = self, let server = server, self.listener === server else { return }
            switch state {
            case .ready:
                guard let port = server.port else { self.reset(); return }
                let fm = FileManager.default
                do {
                    let dir = self.endpoint.deletingLastPathComponent()
                    try fm.createDirectory(at: dir, withIntermediateDirectories: true)
                    // Set owner-only permissions before writing the capability.
                    let temp = dir.appendingPathComponent(".room-audio-" + UUID().uuidString)
                    defer { try? fm.removeItem(at: temp) }
                    guard fm.createFile(atPath: temp.path, contents: nil, attributes: [.posixPermissions: 0o600]) else {
                        self.reset(); return
                    }
                    let data = try JSONSerialization.data(withJSONObject: ["port": Int(port.rawValue), "token": token, "pid": Int(ProcessInfo.processInfo.processIdentifier)])
                    try data.write(to: temp)
                    try fm.moveItem(at: temp, to: self.endpoint)
                } catch { self.reset() }
            case .failed, .cancelled: self.reset()
            default: break
            }
        }
        server.newConnectionHandler = { [weak self, weak server] connection in
            guard let self = self, let server = server, self.listener === server, self.client == nil else { connection.cancel(); return }
            self.client = connection
            connection.stateUpdateHandler = { [weak self, weak connection] state in
                guard let self = self, let connection = connection, self.client === connection else { return }
                switch state {
                case .failed, .cancelled: self.closeClient()
                default: break
                }
            }
            connection.start(queue: self.queue)
            let request = Data((token + "\n").utf8)
            connection.receive(minimumIncompleteLength: request.count, maximumLength: request.count) { [weak self, weak connection] bytes, _, _, _ in
                guard let self = self, let connection = connection, self.client === connection else { return }
                guard bytes == request else { self.closeClient(); return }
                self.capture(id: id)
                // Observe a graceful disconnect even when the input stops producing data.
                connection.receive(minimumIncompleteLength: 1, maximumLength: 1) { [weak self, weak connection] _, _, _, _ in
                    guard let self = self, let connection = connection, self.client === connection else { return }
                    self.closeClient()
                }
            }
            self.queue.asyncAfter(deadline: .now() + 3) { [weak self, weak connection] in
                guard let self = self, let connection = connection, self.client === connection, self.session == nil else { return }
                self.closeClient()
            }
        }
        server.start(queue: queue)
    }

    private func capture(id: String) {
        guard AVCaptureDevice.authorizationStatus(for: .audio) == .authorized,
              let device = Self.inputs().first(where: { $0.uniqueID == id }),
              let input = try? AVCaptureDeviceInput(device: device) else { closeClient(); return }
        let capture = AVCaptureSession()
        let output = AVCaptureAudioDataOutput()
        output.audioSettings = [
            AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 48_000, AVNumberOfChannelsKey: 1,
            AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false,
            AVLinearPCMIsNonInterleaved: false,
        ]
        guard capture.canAddInput(input), capture.canAddOutput(output) else { closeClient(); return }
        capture.addInput(input)
        capture.addOutput(output)
        output.setSampleBufferDelegate(self, queue: sampleQueue)
        session = capture
        capture.startRunning()
        if !capture.isRunning { closeClient() }
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        guard let format = CMSampleBufferGetFormatDescription(sampleBuffer),
              let description = CMAudioFormatDescriptionGetStreamBasicDescription(format)?.pointee,
              description.mSampleRate == 48_000, description.mChannelsPerFrame == 1,
              description.mFormatID == kAudioFormatLinearPCM, description.mBitsPerChannel == 16,
              description.mFormatFlags & (kAudioFormatFlagIsFloat | kAudioFormatFlagIsBigEndian) == 0,
              let buffer = CMSampleBufferGetDataBuffer(sampleBuffer) else { return }
        let count = CMBlockBufferGetDataLength(buffer)
        guard count > 0, count <= 9_600, count % 2 == 0 else { return }
        var bytes = Data(count: count)
        let status = bytes.withUnsafeMutableBytes { p -> OSStatus in
            guard let base = p.baseAddress else { return -1 }
            return CMBlockBufferCopyDataBytes(buffer, atOffset: 0, dataLength: count, destination: base)
        }
        guard status == noErr else { return }
        queue.async {
            guard let current = self.client, self.session?.outputs.contains(where: { $0 === output }) == true,
                  !self.sending else { return }
            self.sending = true
            current.send(content: bytes, completion: .contentProcessed { [weak self, weak current] error in
                guard let self = self, let current = current, self.client === current else { return }
                self.sending = false
                if error != nil { self.closeClient() }
            })
        }
    }
}
