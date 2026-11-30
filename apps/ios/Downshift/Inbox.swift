import FirebaseCore
import Foundation
import Observation

enum Phase: Equatable {
    case queued
    case reading
    case writing(Side)
    case cascading
    case done
    case failed(String)
}

struct Message: Identifiable {
    let id = UUID()
    let customer: String
    let channel: Channel
    let text: String
    let arrivedAt: Date
    var phase: Phase = .queued
    /// Known once routed, before the reply is done.
    var decision: RouteDecision?
    /// The streaming on-device draft for a cloud-routed message.
    var draft: String?
    var reply: Reply?
}

/// The inbox: demo messages arrive one by one and are answered in order.
@MainActor
@Observable
final class InboxStore {
    var messages: [Message] = []
    var playing = false
    var toast: String?
    private(set) var deviceStatus: DeviceStatus = .unavailable("Checking…")
    let firebaseReady = FirebaseApp.app() != nil

    @ObservationIgnored let config = ConfigSource()
    @ObservationIgnored private lazy var router = Router(config: config)
    @ObservationIgnored private var next = 0
    @ObservationIgnored private var feeder: Task<Void, Never>?
    @ObservationIgnored private var queue: [UUID] = []
    @ObservationIgnored private var working = false

    func start() async {
        deviceStatus = router.deviceStatus
        config.onLiveUpdate = { [weak self] text in self?.toast = text }
        await config.start()
        // For screen recordings and tests: start the demo stream without a tap.
        if ProcessInfo.processInfo.arguments.contains("-autoplay") { play() }
    }

    var handled: Int { messages.filter { $0.reply != nil }.count }
    var onDevice: Int { messages.filter { $0.reply?.route == .device }.count }
    var cloudCalls: Int { messages.filter { $0.reply.map { $0.route != .device } ?? false }.count }
    var averageMs: Double? {
        let r = messages.compactMap(\.reply)
        return r.isEmpty ? nil : r.map(\.ms).reduce(0, +) / Double(r.count)
    }
    var remaining: Int { demoMessages.count - next }

    func togglePlay() {
        playing ? pause() : play()
    }

    func play() {
        guard remaining > 0 else { return }
        playing = true
        feeder = Task { [weak self] in
            while let self, self.playing, self.next < demoMessages.count {
                self.receive(demoMessages[self.next])
                self.next += 1
                try? await Task.sleep(for: .seconds(2.5))
            }
            self?.playing = false
        }
    }

    func pause() {
        playing = false
        feeder?.cancel()
    }

    func reset() {
        pause()
        messages = []
        queue = []
        next = 0
    }

    private func receive(_ demo: DemoMessage) {
        let m = Message(customer: demo.customer, channel: demo.channel, text: demo.text, arrivedAt: .now)
        messages.insert(m, at: 0)
        queue.append(m.id)
        Task { await pump() }
    }

    private func pump() async {
        guard !working else { return }
        working = true
        defer { working = false }
        while !queue.isEmpty {
            await process(queue.removeFirst())
        }
    }

    private func update(_ id: UUID, _ change: (inout Message) -> Void) {
        guard let i = messages.firstIndex(where: { $0.id == id }) else { return }
        change(&messages[i])
    }

    private func process(_ id: UUID) async {
        guard let text = messages.first(where: { $0.id == id })?.text else { return }
        update(id) { $0.phase = .reading }
        do {
            let reply = try await router.run(
                text,
                onRoute: { [weak self] d in
                    self?.update(id) { m in
                        m.decision = d
                        m.phase = d.label == "double-checking" ? .cascading : .writing(d.side)
                    }
                },
                onDraft: { [weak self] draft in self?.update(id) { $0.draft = draft } }
            )
            update(id) { m in
                m.reply = reply
                m.phase = .done
            }
        } catch {
            update(id) { $0.phase = .failed(error.localizedDescription) }
        }
    }
}
