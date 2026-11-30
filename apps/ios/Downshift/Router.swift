import FirebaseAILogic
import FirebaseCore
import FoundationModels
import Foundation

/// The Downshift router on iOS, the same pipeline as the TypeScript SDK:
/// 1. rules, no model call;  2. triage on Apple's on-device model (structured output);
/// 3. decide: score vs a Remote Config threshold;  4. execute on-device, or in the cloud
/// (Gemini through Firebase AI Logic) with an instant on-device draft meanwhile;
/// 5. verify on-device answers with fact checks, and cascade to the cloud on a failure.

enum Side: Sendable { case device, cloud }

enum Route: Sendable, Equatable {
    case device
    case cloud
    /// An on-device answer failed a check and the cloud rewrote it.
    case cascade
}

struct RouteDecision: Sendable {
    let side: Side
    /// What a seller reads on the badge, e.g. "free", "refund request".
    let label: String
    /// One sentence for the details.
    let explain: String
}

struct Reply: Sendable {
    let text: String
    let route: Route
    let label: String
    let explain: String
    /// The on-device draft shown before a cloud reply.
    let draft: String?
    let ms: Double
    /// The check that failed, for a cascade.
    let failedCheck: String?
}

@Generable(description: "How to handle one customer message")
struct Triage {
    @Guide(description: "What the customer wants", .anyOf(["stock", "size", "price", "ship", "order", "return", "complaint", "custom", "care", "other"]))
    var intent: String
    @Guide(description: "How hard the message is to answer well, 1 trivial to 5 hard", .range(1...5))
    var complexity: Int
    @Guide(description: "Customer mood", .anyOf(["positive", "neutral", "negative"]))
    var sentiment: String
}

enum DeviceStatus: Equatable {
    case available
    case unavailable(String)
}

// MARK: - Rules (no model call)

enum Rules {
    static func personalDetails(_ text: String) -> Bool {
        let phone = #"(?:\+?91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b"#
        let email = #"\b[\w.+-]+@[\w-]+\.[\w.-]+\b"#
        let address = #"\b(flat|house|plot|apartment|tower|street|road|lane|nagar|colony|sector)\b"#
        let pin = #"\b[1-9]\d{2}\s?\d{3}\b"#
        func has(_ p: String) -> Bool { text.range(of: p, options: [.regularExpression, .caseInsensitive]) != nil }
        return has(phone) || has(email) || (has(address) && has(pin))
    }

    static func questionCount(_ text: String) -> Int {
        let marks = text.filter { $0 == "?" }.count
        let numbered = text.matches(of: /(^|\s)\d[.)]\s/).count
        return max(marks, numbered)
    }

    /// A settled route, or nil to let triage decide. `private` pins the message to the device.
    static func apply(_ text: String, config: RouterConfig, device: DeviceStatus) -> (RouteDecision, isPrivate: Bool)? {
        if personalDetails(text) {
            return (RouteDecision(side: .device, label: "private",
                                  explain: "This message has personal details, so it was answered on this iPhone and never sent to the cloud."), true)
        }
        if config.deviceKillSwitch {
            return (RouteDecision(side: .cloud, label: "on-device paused", explain: "On-device replies are paused from Remote Config."), false)
        }
        if case .unavailable = device {
            return (RouteDecision(side: .cloud, label: "no on-device model", explain: "Apple Intelligence isn't available, so every reply uses the cloud."), false)
        }
        if text.range(of: #"[\u0900-\u097F]"#, options: .regularExpression) != nil {
            return (RouteDecision(side: .cloud, label: "Hindi message", explain: "Written in Hindi script, which the cloud replies to more reliably."), false)
        }
        let lower = text.lowercased()
        if let word = config.preRouteKeywords.first(where: { lower.contains($0.lowercased()) }) {
            let label: String
            switch word {
            case "refund", "money back", "paisa wapas", "paise wapas": label = "refund request"
            case "consumer court", "legal", "lawyer", "police": label = "legal threat"
            case "chargeback": label = "payment dispute"
            case "cancel": label = "cancellation"
            default: label = word
            }
            return (RouteDecision(side: .cloud, label: label, explain: "Sensitive message (\(label)), so it went to the cloud."), false)
        }
        if config.preRouteMaxChars > 0, text.count > config.preRouteMaxChars {
            return (RouteDecision(side: .cloud, label: "long message", explain: "A long message is better handled by the cloud."), false)
        }
        let q = questionCount(text)
        if config.preRouteMaxQuestions > 0, q >= config.preRouteMaxQuestions {
            return (RouteDecision(side: .cloud, label: "\(q) questions", explain: "\(q) questions in one message: the cloud answers them all more reliably."), false)
        }
        return nil
    }
}

// MARK: - Decide

enum Decide {
    /// Same weights as the TypeScript SDK: complexity matters most, then sentiment, then a
    /// prior pass rate (iOS doesn't learn from spot-checks yet).
    static func decide(_ t: Triage, threshold: Double) -> RouteDecision {
        let scale = [1.0, 0.85, 0.55, 0.2, 0.0]
        let complexity = scale[min(max(t.complexity, 1), 5) - 1]
        let sentiment = t.sentiment == "negative" ? 0.0 : 1.0
        let triageScore = (0.6 * complexity + 0.2 * sentiment) / 0.8
        let score = 0.8 * triageScore + 0.2 * 0.8
        if score >= threshold {
            return RouteDecision(side: .device, label: "free",
                                 explain: String(format: "Written by Apple's on-device model. Score %.2f ≥ %.2f.", score, threshold))
        }
        if t.complexity >= 4 {
            return RouteDecision(side: .cloud, label: "complex question", explain: "The on-device model rated this message as hard.")
        }
        if t.sentiment == "negative" {
            return RouteDecision(side: .cloud, label: "upset customer", explain: "The customer sounds upset; the cloud replied.")
        }
        return RouteDecision(side: .cloud, label: "harder message",
                             explain: String(format: "Score %.2f is below the %.2f threshold from Remote Config.", score, threshold))
    }
}

// MARK: - Verify

enum Checks {
    /// The name of the first failed check, or nil when the answer is fine.
    static func firstFailure(reply: String, message: String) -> String? {
        let digits = reply.replacingOccurrences(of: ",", with: "")
        let lower = message.lowercased()
        let asksPrice = ["price", "cost", "how much", "kitne", "kitna"].contains { lower.contains($0) }
        if asksPrice {
            for p in Shop.mentioned(in: message) where !digits.contains(String(p.priceInr)) {
                return "price"
            }
        }
        // Size: a measurement maps to one size in the chart.
        if let m = message.firstMatch(of: /(\d{2})\s*(?:inch|in)?\s*(bust|waist|hip)|(bust|waist|hip)\s*(?:is\s*)?(\d{2})/) {
            let value = Int(m.1 ?? m.4 ?? "") ?? 0
            let measure = String(m.2 ?? m.3 ?? "")
            let row = Shop.sizeChart.first { r in
                switch measure {
                case "bust": return r.bust == value
                case "waist": return r.waist == value
                default: return r.hip == value
                }
            }
            if let row, reply.range(of: "\\b\(row.size)\\b", options: .regularExpression) == nil {
                return "size"
            }
        }
        // Delivery time for a named city.
        if lower.contains("deliver") || lower.contains("how long") || lower.contains("how many days") {
            let metro = Shop.metroCities.contains { lower.contains($0.lowercased()) }
            let other = Shop.otherCities.contains { lower.contains($0.lowercased()) }
            let want = metro ? "3" : other ? "5" : nil
            if let want, reply.range(of: "\(want)\\s*(-|–|to)\\s*\\d", options: .regularExpression) == nil {
                return "delivery time"
            }
        }
        if reply.range(of: #"refund (has been |is |was )?(approved|processed|issued)"#, options: [.regularExpression, .caseInsensitive]) != nil {
            return "refund promise"
        }
        return nil
    }
}

// MARK: - Router

@MainActor
final class Router {
    private let config: ConfigSource
    /// nil without a GoogleService-Info.plist: replies stay on-device.
    private lazy var ai: FirebaseAI? = FirebaseApp.app() == nil ? nil : FirebaseAI.firebaseAI(backend: .googleAI())

    init(config: ConfigSource) { self.config = config }

    var deviceStatus: DeviceStatus {
        switch SystemLanguageModel.default.availability {
        case .available: return .available
        case .unavailable(.appleIntelligenceNotEnabled): return .unavailable("Turn on Apple Intelligence in Settings to answer on this iPhone.")
        case .unavailable(.deviceNotEligible): return .unavailable("This device can't run Apple Intelligence.")
        case .unavailable(.modelNotReady): return .unavailable("Apple's on-device model is still downloading.")
        case .unavailable: return .unavailable("Apple's on-device model isn't available.")
        }
    }

    private var deviceInstructions: String {
        """
        Reply to a customer of \(Shop.name), \(Shop.about), using only the shop details sent with the message.
        Answer each question from those details. Size questions: match the measurement to the size chart and say if that size is in stock.
        Use only numbers found in the details or the message. Never promise refunds.
        Warm, brief, plain text, no emoji, in the customer's language (Hinglish stays Hinglish). Sign off "\(Shop.signOff)". Write only the reply.
        """
    }

    private var cloudInstructions: String {
        """
        You write replies to customers of \(Shop.name), \(Shop.about). Details about the shop come with each message.
        - Answer every question the customer asks, using those details: prices, stock, sizes, care, delivery, returns, payment.
        - If the customer mentions a date or deadline, acknowledge it and say what can be done in time.
        - Order records are not visible to you; promise one follow-up on an order's status at most.
        - Never promise or approve a refund, replacement or exception; say it will be reviewed.
        - Use only numbers that appear in the details or in the customer's message.
        - Reply in the customer's language: English, Hindi, or Hinglish written in English letters.
        - Warm and brief. Sign off "\(Shop.signOff)". Plain text only: no emoji, no markdown. Write only the reply.
        """
    }

    private func prompt(_ message: String) -> String {
        "Shop details:\n\(Shop.facts)\n\nCustomer message:\n\(message)"
    }

    private func onDevice(_ message: String) async throws -> String {
        let session = LanguageModelSession(model: SystemLanguageModel.default, instructions: Instructions(deviceInstructions))
        return try await session.respond(to: prompt(message)).content
    }

    private func inCloud(_ message: String) async throws -> String {
        guard let ai else { throw RouterError.noFirebase }
        let name = config.current.cloudModel
        guard !name.isEmpty else { throw RouterError.noCloudModel }
        let model = ai.geminiLanguageModel(name: name)
        let session = LanguageModelSession(model: model, instructions: Instructions(cloudInstructions))
        return try await session.respond(to: prompt(message)).content
    }

    private func triage(_ message: String) async throws -> Triage {
        let session = LanguageModelSession(
            model: SystemLanguageModel.default,
            instructions: Instructions("Classify one incoming customer message for a small clothing shop."))
        return try await session.respond(to: message, generating: Triage.self).content
    }

    /// Routes one message. `onRoute` fires as soon as the side is known; `onDraft` streams
    /// the on-device draft for a cloud-routed message.
    func run(
        _ message: String,
        onRoute: @MainActor (RouteDecision) -> Void,
        onDraft: @escaping @MainActor (String) -> Void
    ) async throws -> Reply {
        let start = Date()
        let cfg = config.current
        let device = deviceStatus

        let decision: RouteDecision
        if let (rule, _) = Rules.apply(message, config: cfg, device: device) {
            decision = rule
        } else {
            do {
                decision = Decide.decide(try await triage(message), threshold: cfg.thresholdDefault)
            } catch {
                decision = RouteDecision(side: .cloud, label: "unclear message", explain: "The on-device model couldn't classify this message.")
            }
        }
        onRoute(decision)
        let ms = { Date().timeIntervalSince(start) * 1000 }

        if decision.side == .cloud {
            // Instant draft from the device while the cloud writes the final reply.
            var draft: String?
            let draftTask: Task<Void, Never>? =
                cfg.instantDraft && device == .available
                ? Task { @MainActor in
                    let session = LanguageModelSession(model: SystemLanguageModel.default, instructions: Instructions(deviceInstructions))
                    do {
                        for try await snapshot in session.streamResponse(to: prompt(message)) {
                            draft = snapshot.content
                            onDraft(snapshot.content)
                        }
                    } catch {}
                }
                : nil
            let text = try await inCloud(message)
            draftTask?.cancel()
            return Reply(text: text, route: .cloud, label: decision.label, explain: decision.explain, draft: draft, ms: ms(), failedCheck: nil)
        }

        let text = try await onDevice(message)
        if let failed = Checks.firstFailure(reply: text, message: message), Rules.personalDetails(message) == false {
            onDraft(text)
            onRoute(RouteDecision(side: .cloud, label: "double-checking", explain: ""))
            let fixed = try await inCloud(message)
            return Reply(text: fixed, route: .cascade, label: "double-checked \(failed)",
                         explain: "The on-device answer got the \(failed) wrong, so the cloud rewrote it.",
                         draft: text, ms: ms(), failedCheck: failed)
        }
        return Reply(text: text, route: .device, label: decision.label, explain: decision.explain, draft: nil, ms: ms(), failedCheck: nil)
    }
}

enum RouterError: LocalizedError {
    case noCloudModel
    case noFirebase
    var errorDescription: String? {
        switch self {
        case .noFirebase: "Add GoogleService-Info.plist to enable cloud replies (see the README)."

        case .noCloudModel: "Set ds_cloud_model in Remote Config to a Gemini model to enable cloud replies."
        }
    }
}
