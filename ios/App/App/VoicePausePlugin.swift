import AVFoundation
import Capacitor
import Speech
import UIKit

@objc(VoicePausePlugin)
final class VoicePausePlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "VoicePausePlugin"
    let jsName = "VoicePause"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "availability", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "prepare", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "authorize", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise)
    ]

    @MainActor private var cancelSession: (() -> Void)?
    @MainActor private var sessionID: Int?

    override func load() {
        NotificationCenter.default.addObserver(
            self, selector: #selector(interrupt), name: UIApplication.willResignActiveNotification, object: nil
        )
        NotificationCenter.default.addObserver(
            self, selector: #selector(audioInterrupted(_:)), name: AVAudioSession.interruptionNotification, object: nil
        )
    }

    @objc func availability(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard #available(iOS 26, *),
                  let transcriber = await transcriber(for: call.getString("language")) else {
                call.resolve(["status": "unavailable"])
                return
            }
            let status = await AssetInventory.status(forModules: [transcriber])
            switch status {
            case .installed: call.resolve(["status": "available"])
            case .supported, .downloading: call.resolve(["status": "downloadable"])
            default: call.resolve(["status": "unavailable"])
            }
        }
    }

    @objc func prepare(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard #available(iOS 26, *),
                  let transcriber = await transcriber(for: call.getString("language")) else {
                call.resolve(["ready": false])
                return
            }
            do {
                let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber])
                try await request?.downloadAndInstall()
                let ready = await AssetInventory.status(forModules: [transcriber]) == .installed
                call.resolve(["ready": ready])
            } catch {
                call.resolve(["ready": false])
            }
        }
    }

    @objc func authorize(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard #available(iOS 26, *) else {
                call.resolve(["granted": false])
                return
            }
            let granted = await AVAudioApplication.requestRecordPermission()
            call.resolve(["granted": granted])
        }
    }

    @objc func start(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard #available(iOS 26, *), let id = call.getInt("id"),
                  UIApplication.shared.applicationState == .active,
                  AVAudioApplication.shared.recordPermission == .granted else {
                call.reject("Microphone unavailable", "not-allowed")
                return
            }

            endSession()
            sessionID = id
            let task = Task { @MainActor in
                guard let transcriber = await transcriber(for: call.getString("language")) else {
                    if sessionID == id { endSession() }
                    call.reject("Spanish recognition unavailable", "language-not-supported")
                    return
                }
                guard sessionID == id else {
                    call.reject("Listening canceled", "aborted")
                    return
                }

                let session = VoicePauseSession(transcriber: transcriber)
                cancelSession = { session.stop() }
                do {
                    try await session.start()
                } catch {
                    let canceled = sessionID != id
                    if !canceled { endSession() }
                    call.reject("Could not start listening", canceled ? "aborted" : "audio-capture")
                    return
                }
                guard sessionID == id else {
                    call.reject("Listening canceled", "aborted")
                    return
                }

                call.resolve()
                var pendingCommand: Task<Void, Never>?
                defer { pendingCommand?.cancel() }
                do {
                    for try await result in transcriber.results {
                        guard sessionID == id else { return }
                        let command = String(result.text.characters).lowercased()
                            .trimmingCharacters(in: .whitespacesAndNewlines.union(.punctuationCharacters))
                        guard command == "buenas" else {
                            pendingCommand?.cancel()
                            pendingCommand = nil
                            continue
                        }
                        if result.isFinal {
                            completeCommand(id)
                            return
                        }
                        // The final result may come after the next card. Give the
                        // recognizer time to replace partial text with a longer phrase.
                        if pendingCommand == nil {
                            pendingCommand = Task { @MainActor in
                                do {
                                    try await Task.sleep(for: .milliseconds(450))
                                    self.completeCommand(id)
                                } catch {
                                    // A later result superseded this command.
                                }
                            }
                        }
                    }
                    finishSession(id, error: nil)
                } catch {
                    finishSession(id, error: "audio-capture")
                }
            }
            cancelSession = { task.cancel() }
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        Task { @MainActor in
            if let id = call.getInt("id"), sessionID == id { endSession() }
            call.resolve()
        }
    }

    @objc private func interrupt() {
        Task { @MainActor in
            if let id = sessionID { finishSession(id, error: "aborted") }
        }
    }

    @objc private func audioInterrupted(_ notification: Notification) {
        if notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.began.rawValue {
            interrupt()
        }
    }

    @MainActor private func endSession() {
        sessionID = nil
        cancelSession?()
        cancelSession = nil
    }

    @MainActor private func completeCommand(_ id: Int) {
        guard sessionID == id else { return }
        endSession()
        notifyListeners("speech", data: ["id": id, "command": true])
    }

    @MainActor private func finishSession(_ id: Int, error: String?) {
        guard sessionID == id else { return }
        endSession()
        var event: [String: Any] = ["id": id]
        if let error { event["error"] = error }
        notifyListeners("speech", data: event)
    }

    @available(iOS 26, *)
    @MainActor private func transcriber(for language: String?) async -> SpeechTranscriber? {
        guard let language, ["es-MX", "es-ES", "es"].contains(language), SpeechTranscriber.isAvailable,
              let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: language)) else {
            return nil
        }
        return SpeechTranscriber(locale: locale, preset: .progressiveTranscription)
    }
}

@available(iOS 26, *)
@MainActor
private final class VoicePauseSession {
    private static let bufferSize: AVAudioFrameCount = 1024
    private let analyzer: SpeechAnalyzer
    private let modules: [any SpeechModule]
    private let engine = AVAudioEngine()
    private let input = AsyncStream.makeStream(of: AnalyzerInput.self, bufferingPolicy: .bufferingNewest(100))
    private var restoreAudioSession: (() -> Void)?
    private var hasTap = false
    private var stopped = false

    init(transcriber: SpeechTranscriber) {
        modules = [transcriber]
        analyzer = SpeechAnalyzer(
            modules: modules,
            options: .init(priority: .userInitiated, modelRetention: .lingering)
        )
    }

    func start() async throws {
        guard await AssetInventory.status(forModules: modules) == .installed,
              let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: modules) else {
            throw AudioError.unavailable
        }
        try await analyzer.prepareToAnalyze(in: format)
        try await analyzer.start(inputSequence: input.stream)
        guard !stopped, UIApplication.shared.applicationState == .active else { throw CancellationError() }

        let audioSession = AVAudioSession.sharedInstance()
        let category = audioSession.category
        let mode = audioSession.mode
        let options = audioSession.categoryOptions
        try audioSession.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothHFP])
        restoreAudioSession = {
            try? audioSession.setActive(false, options: .notifyOthersOnDeactivation)
            try? audioSession.setCategory(category, mode: mode, options: options)
        }
        try audioSession.setActive(true)

        let node = engine.inputNode
        let sourceFormat = node.outputFormat(forBus: 0)
        guard sourceFormat.channelCount > 0, sourceFormat.sampleRate > 0,
              let converter = AVAudioConverter(from: sourceFormat, to: format) else {
            throw AudioError.unavailable
        }
        let continuation = input.continuation
        let sampleRateRatio = format.sampleRate / sourceFormat.sampleRate
        node.installTap(onBus: 0, bufferSize: Self.bufferSize, format: sourceFormat) { buffer, _ in
            Self.boostQuietInput(buffer)
            let capacity = AVAudioFrameCount(ceil(Double(buffer.frameLength) * sampleRateRatio)) + 1
            guard let converted = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else { return }
            var consumed = false
            var error: NSError?
            let status = converter.convert(to: converted, error: &error) { _, status in
                status.pointee = consumed ? .noDataNow : .haveData
                defer { consumed = true }
                return consumed ? nil : buffer
            }
            if status != .error, converted.frameLength > 0 {
                continuation.yield(AnalyzerInput(buffer: converted))
            }
        }
        hasTap = true
        engine.prepare()
        try engine.start()
    }

    func stop() {
        stopped = true
        engine.stop()
        if hasTap {
            engine.inputNode.removeTap(onBus: 0)
            hasTap = false
        }
        restoreAudioSession?()
        restoreAudioSession = nil
        input.continuation.finish()
        Task { await analyzer.cancelAndFinishNow() }
    }

    private nonisolated static func boostQuietInput(_ buffer: AVAudioPCMBuffer) {
        guard let channels = buffer.floatChannelData, buffer.frameLength > 0 else { return }
        let frames = Int(buffer.frameLength)
        let channelCount = Int(buffer.format.channelCount)
        let stride = buffer.stride
        var peak: Float = 0
        var squares: Float = 0
        for channel in 0..<channelCount {
            for frame in 0..<frames {
                let sample = channels[channel][frame * stride]
                peak = max(peak, abs(sample))
                squares += sample * sample
            }
        }
        guard peak > 0 else { return }
        let rms = sqrt(squares / Float(frames * channelCount))
        let gain = min(6, 0.08 / rms, 0.95 / peak)
        guard gain > 1 else { return }
        for channel in 0..<channelCount {
            for frame in 0..<frames {
                channels[channel][frame * stride] *= gain
            }
        }
    }

    private enum AudioError: Error { case unavailable }
}
