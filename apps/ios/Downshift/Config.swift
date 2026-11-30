import FirebaseCore
import FirebaseRemoteConfig
import Foundation

/// Routing settings from Remote Config: the same parameters as the web app, so one console
/// change tunes both platforms. Model names come only from here, never from code.
struct RouterConfig: Sendable, Equatable {
    var thresholdDefault = 0.6
    var preRouteMaxChars = 600
    var preRouteMaxQuestions = 3
    var preRouteKeywords = [
        "refund", "money back", "paisa wapas", "paise wapas", "consumer court", "cancel",
        "complaint", "chargeback", "legal", "lawyer", "police", "fraud",
    ]
    var deviceKillSwitch = false
    var instantDraft = true
    /// `ds_cloud_model`. Empty means not configured.
    var cloudModel = ""
}

@MainActor
final class ConfigSource {
    /// nil when Firebase isn't configured (no GoogleService-Info.plist): defaults apply.
    private let rc: RemoteConfig? = FirebaseApp.app() == nil ? nil : RemoteConfig.remoteConfig()
    private(set) var current = RouterConfig()
    /// Called with a short description when a published change arrives in real time.
    var onLiveUpdate: ((String) -> Void)?

    init() {
        guard let rc else { return }
        let settings = RemoteConfigSettings()
        settings.minimumFetchInterval = 60
        rc.configSettings = settings
        let d = RouterConfig()
        let keywords = (try? JSONEncoder().encode(d.preRouteKeywords))
            .flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
        rc.setDefaults([
            "ds_threshold_default": NSNumber(value: d.thresholdDefault),
            "ds_preroute_max_chars": NSNumber(value: d.preRouteMaxChars),
            "ds_preroute_max_questions": NSNumber(value: d.preRouteMaxQuestions),
            "ds_preroute_keywords": keywords as NSString,
            "ds_device_kill_switch": NSNumber(value: d.deviceKillSwitch),
            "ds_instant_draft": NSNumber(value: d.instantDraft),
            "ds_cloud_model": "" as NSString,
        ])
        current = read()
    }

    func start() async {
        guard let rc else { return }
        _ = try? await rc.fetchAndActivate()
        current = read()
        // Real-time: a template published in the console applies to the next message.
        rc.addOnConfigUpdateListener { [weak self] _, error in
            guard error == nil, let self else { return }
            rc.activate { _, _ in
                Task { @MainActor in
                    let before = self.current
                    self.current = self.read()
                    if before.thresholdDefault != self.current.thresholdDefault {
                        self.onLiveUpdate?(
                            String(format: "Remote Config: threshold %.2f → %.2f", before.thresholdDefault, self.current.thresholdDefault))
                    } else if before != self.current {
                        self.onLiveUpdate?("Remote Config updated")
                    }
                }
            }
        }
    }

    private func read() -> RouterConfig {
        var c = RouterConfig()
        guard let rc else { return c }
        let threshold = rc.configValue(forKey: "ds_threshold_default").numberValue.doubleValue
        if (0...1).contains(threshold) { c.thresholdDefault = threshold }
        let chars = rc.configValue(forKey: "ds_preroute_max_chars").numberValue.intValue
        if chars >= 0 { c.preRouteMaxChars = chars }
        let questions = rc.configValue(forKey: "ds_preroute_max_questions").numberValue.intValue
        if questions >= 0 { c.preRouteMaxQuestions = questions }
        if let data = rc.configValue(forKey: "ds_preroute_keywords").stringValue.data(using: .utf8),
            let words = try? JSONDecoder().decode([String].self, from: data), !words.isEmpty
        {
            c.preRouteKeywords = words
        }
        c.deviceKillSwitch = rc.configValue(forKey: "ds_device_kill_switch").boolValue
        c.instantDraft = rc.configValue(forKey: "ds_instant_draft").boolValue
        c.cloudModel = rc.configValue(forKey: "ds_cloud_model").stringValue
            .trimmingCharacters(in: .whitespaces)
        return c
    }
}
