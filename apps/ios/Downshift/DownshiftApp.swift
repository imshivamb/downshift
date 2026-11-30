import FirebaseAppCheck
import FirebaseCore
import SwiftUI

@main
struct DownshiftApp: App {
    @State private var store: InboxStore

    init() {
        // App Check with the debug provider (debug tokens are allowed for the hackathon).
        // The token prints in the Xcode console on first launch; register it in the Firebase
        // console under App Check → Apps → your iOS app → Manage debug tokens.
        if Bundle.main.path(forResource: "GoogleService-Info", ofType: "plist") != nil {
            AppCheck.setAppCheckProviderFactory(AppCheckDebugProviderFactory())
            FirebaseApp.configure()
        }
        _store = State(initialValue: InboxStore())
    }

    var body: some Scene {
        WindowGroup {
            InboxView()
                .environment(store)
                .task { await store.start() }
        }
    }
}
