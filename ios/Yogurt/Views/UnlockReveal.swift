import SwiftUI

@MainActor @Observable
final class UnlockRevealState {
    var began: Date?
}

/// The real lock cover, released only after its window has hidden.
struct UnlockReveal: View {
    let state: UnlockRevealState
    let finished: () -> Void

    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 120, paused: state.began == nil)) { tick in
            let elapsed = state.began.map { tick.date.timeIntervalSince($0) } ?? 0
            LaunchCover()
                .opacity(UnlockMotion.opacity(elapsed: elapsed))
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(S.unlockReason)
        .accessibilityAddTraits(.isModal)
        .sensoryFeedback(.impact(weight: .light), trigger: state.began != nil)
        .task(id: state.began) {
            guard state.began != nil else { return }
            do { try await Task.sleep(for: .seconds(UnlockMotion.duration)) }
            catch { return }
            finished()
        }
    }
}

enum UnlockMotion {
    static let duration = 0.2

    static func opacity(elapsed: Double) -> Double {
        1 - min(1, max(0, elapsed / duration))
    }
}
