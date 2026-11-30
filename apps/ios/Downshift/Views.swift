import SwiftUI

extension Color {
    static let ink = Color(red: 0x17 / 255, green: 0x1b / 255, blue: 0x34 / 255)
    static let indigo = Color(red: 0x2b / 255, green: 0x3a / 255, blue: 0x8f / 255)
    static let canvas = Color(red: 0xf4 / 255, green: 0xf5 / 255, blue: 0xf8 / 255)
    static let device = Color(red: 0x17 / 255, green: 0x78 / 255, blue: 0x4d / 255)
    static let deviceSoft = Color(red: 0xe3 / 255, green: 0xf2 / 255, blue: 0xea / 255)
    static let cloud = Color(red: 0xa5 / 255, green: 0x67 / 255, blue: 0x0b / 255)
    static let cloudSoft = Color(red: 0xfb / 255, green: 0xf0 / 255, blue: 0xd8 / 255)
}

struct InboxView: View {
    @Environment(InboxStore.self) private var store

    var body: some View {
        NavigationStack {
            List {
                Section {
                    SavingsHeader()
                        .listRowInsets(EdgeInsets())
                        .listRowBackground(Color.clear)
                }
                if !store.firebaseReady {
                    Section {
                        Label("Cloud is off: add GoogleService-Info.plist (see the README).", systemImage: "exclamationmark.triangle")
                            .font(.footnote)
                            .foregroundStyle(Color.cloud)
                    }
                }
                if case .unavailable(let why) = store.deviceStatus {
                    Section {
                        Label(why, systemImage: "cloud")
                            .font(.footnote)
                            .foregroundStyle(Color.cloud)
                    }
                }
                Section {
                    if store.messages.isEmpty {
                        Text("No messages yet. Tap Play to replay a day of \(Shop.name)’s DMs.")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .padding(.vertical, 24)
                    }
                    ForEach(store.messages) { m in
                        NavigationLink(value: m.id) { MessageRow(message: m) }
                    }
                }
            }
            .listStyle(.insetGrouped)
            .animation(.snappy, value: store.messages.map(\.id))
            .navigationTitle(Shop.name)
            .navigationDestination(for: UUID.self) { id in MessageDetail(id: id) }
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        store.togglePlay()
                    } label: {
                        Label(store.playing ? "Pause" : "Play", systemImage: store.playing ? "pause.fill" : "play.fill")
                    }
                    .disabled(!store.playing && store.remaining == 0)
                }
                ToolbarItem(placement: .topBarLeading) {
                    Button("Reset", systemImage: "arrow.counterclockwise") { store.reset() }
                        .disabled(store.messages.isEmpty)
                }
            }
            .overlay(alignment: .bottom) { ToastView() }
        }
        .tint(.indigo)
    }
}

struct SavingsHeader: View {
    @Environment(InboxStore.self) private var store

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline) {
                Metric(label: "Handled", value: "\(store.handled)")
                Metric(
                    label: "On this iPhone",
                    value: store.handled == 0 ? "–" : "\(Int((Double(store.onDevice) / Double(store.handled) * 100).rounded()))%",
                    color: store.handled == 0 ? .ink : .device)
                Metric(label: "Cloud calls", value: "\(store.cloudCalls)", color: store.cloudCalls == 0 ? .ink : .cloud)
                Metric(label: "Avg reply", value: store.averageMs.map { String(format: "%.1f s", $0 / 1000) } ?? "–")
            }
            HStack(spacing: 3) {
                ForEach(store.messages.reversed()) { m in
                    RoundedRectangle(cornerRadius: 2)
                        .fill(tickColor(m))
                        .frame(maxWidth: 14, maxHeight: 16)
                }
                if store.messages.isEmpty {
                    Capsule().fill(Color.secondary.opacity(0.15)).frame(height: 5)
                }
            }
            .frame(height: 16, alignment: .bottom)
            .animation(.spring(duration: 0.35), value: store.messages.map { $0.reply?.route })
        }
        .padding(16)
        .background(.background, in: RoundedRectangle(cornerRadius: 18))
    }

    private func tickColor(_ m: Message) -> Color {
        switch m.reply?.route {
        case .device: .device
        case .cloud, .cascade: .cloud
        case nil: .indigo.opacity(0.18)
        }
    }
}

struct Metric: View {
    let label: String
    let value: String
    var color: Color = .ink

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
            Text(value).font(.title3.weight(.semibold)).monospacedDigit().foregroundStyle(color)
                .contentTransition(.numericText())
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct MessageRow: View {
    let message: Message

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Text(initials(message.customer))
                .font(.caption.weight(.semibold))
                .foregroundStyle(Color.ink.opacity(0.7))
                .frame(width: 36, height: 36)
                .background(Color.canvas, in: Circle())
            VStack(alignment: .leading, spacing: 4) {
                Text(message.customer).font(.subheadline.weight(.semibold)).foregroundStyle(Color.ink)
                Text(message.text).font(.footnote).foregroundStyle(.secondary).lineLimit(2)
                StatusLine(message: message)
            }
        }
        .padding(.vertical, 4)
    }

    private func initials(_ name: String) -> String {
        name.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined()
    }
}

struct StatusLine: View {
    let message: Message

    var body: some View {
        Group {
            switch message.phase {
            case .queued: Text("In line").foregroundStyle(.secondary)
            case .reading, .writing, .cascading: Text("Drafting…").foregroundStyle(Color.indigo)
            case .failed: Text("Needs a retry").foregroundStyle(.red)
            case .done: if let r = message.reply { RouteBadge(route: r.route, label: r.label) }
            }
        }
        .font(.caption)
    }
}

struct RouteBadge: View {
    let route: Route
    let label: String

    var body: some View {
        let device = route == .device
        Label {
            Text("\(device ? "On-device" : "Cloud") · \(label)")
        } icon: {
            Image(systemName: device ? "iphone" : "cloud")
        }
        .font(.caption.weight(.medium))
        .padding(.horizontal, 8)
        .padding(.vertical, 3)
        .foregroundStyle(device ? Color.device : Color.cloud)
        .background(device ? Color.deviceSoft : Color.cloudSoft, in: Capsule())
    }
}

struct MessageDetail: View {
    @Environment(InboxStore.self) private var store
    let id: UUID

    var body: some View {
        if let m = store.messages.first(where: { $0.id == id }) {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("\(m.customer.split(separator: " ").first ?? "") wrote").font(.caption).foregroundStyle(.secondary)
                        Text(m.text)
                            .padding(14)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(Color.canvas, in: RoundedRectangle(cornerRadius: 16))
                    }
                    ReplyCard(message: m)
                }
                .padding(20)
            }
            .navigationTitle(m.customer)
            .navigationBarTitleDisplayMode(.inline)
        }
    }
}

struct ReplyCard: View {
    let message: Message

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Your reply").font(.caption).foregroundStyle(.secondary)
                Spacer()
                if let r = message.reply {
                    RouteBadge(route: r.route, label: r.label)
                } else if let d = message.decision {
                    RouteBadge(route: d.side == .device ? .device : .cloud, label: d.label).opacity(0.7)
                }
            }
            ZStack(alignment: .topLeading) {
                if let r = message.reply {
                    Text(r.text)
                        .textSelection(.enabled)
                        .transition(.blurReplace)
                        .id("final")
                } else {
                    VStack(alignment: .leading, spacing: 8) {
                        if let draft = message.draft {
                            Text(draft)
                                .foregroundStyle(message.phase == .cascading ? Color.secondary : Color.ink.opacity(0.55))
                                .strikethrough(message.phase == .cascading, color: .cloud.opacity(0.5))
                        } else {
                            ProgressView().padding(.vertical, 6)
                        }
                        if case .failed = message.phase {} else {
                            Text(caption).font(.caption).foregroundStyle(captionColor)
                        }
                    }
                    .transition(.blurReplace)
                    .id("working")
                }
            }
            .animation(.smooth(duration: 0.45), value: message.reply?.text)
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.background, in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Color.secondary.opacity(0.15)))

            if let r = message.reply {
                Text("\(r.explain) Ready in \(String(format: "%.1f", r.ms / 1000)) s.")
                    .font(.footnote).foregroundStyle(.secondary)
                if let draft = r.draft {
                    DisclosureGroup(r.route == .cascade ? "On-device answer that failed the check" : "Instant draft from this iPhone") {
                        Text(draft).font(.footnote).foregroundStyle(.secondary).padding(.top, 4)
                    }
                    .font(.footnote)
                }
                Button("Copy reply", systemImage: "doc.on.doc") { UIPasteboard.general.string = r.text }
                    .buttonStyle(.bordered)
            }
            if case .failed(let why) = message.phase {
                Text(why).font(.footnote).foregroundStyle(.red)
            }
        }
    }

    private var caption: String {
        switch message.phase {
        case .cascading: "Double-checking with cloud…"
        case .writing(.cloud): message.draft == nil ? "The cloud is writing the reply…" : "Instant draft from this iPhone. The cloud is writing the final reply."
        case .writing(.device): "Writing on this iPhone with Apple’s on-device model."
        case .queued: "In line."
        default: "Reading the message on this iPhone."
        }
    }

    private var captionColor: Color {
        switch message.phase {
        case .cascading, .writing(.cloud): .cloud
        default: .secondary
        }
    }
}

struct ToastView: View {
    @Environment(InboxStore.self) private var store

    var body: some View {
        if let text = store.toast {
            Text(text)
                .font(.footnote.weight(.medium))
                .foregroundStyle(.white)
                .padding(.horizontal, 14).padding(.vertical, 10)
                .background(Color.ink, in: Capsule())
                .padding(.bottom, 24)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .task(id: text) {
                    try? await Task.sleep(for: .seconds(3.5))
                    withAnimation { store.toast = nil }
                }
        }
    }
}
