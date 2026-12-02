// Compiled by check-lock.py with the unmodified production controller and phase enum.
import Foundation
import Observation

enum ScenePhase { case active, inactive, background }
struct Transaction { var disablesAnimations = false }
func withTransaction(_ transaction: Transaction, _ body: () -> Void) { precondition(transaction.disablesAnimations); body() }
enum Policy { case deviceOwnerAuthentication }
enum S { static let unlockReason = "Unlock test"; static let unlockFailed = "Failed test" }
let lockPurple = 0

@MainActor final class UserDefaults {
    static let standard = UserDefaults()
    var lockEnabled = true
    func bool(forKey key: String) -> Bool { precondition(key == "lockWithFaceID"); return lockEnabled }
}
struct LAError: Error {
    enum Code { case userCancel, systemCancel, appCancel, authenticationFailed }
    let code: Code
}
@MainActor final class LAContext {
    static var available = true
    static var calls: [LAContext] = []
    var pending: CheckedContinuation<Bool, any Error>?
    var invalidated = false
    func canEvaluatePolicy(_ policy: Policy, error: UnsafeMutablePointer<NSError?>?) -> Bool { Self.available }
    func evaluatePolicy(_ policy: Policy, localizedReason: String) async throws -> Bool {
        precondition(policy == .deviceOwnerAuthentication && localizedReason == S.unlockReason)
        return try await withCheckedThrowingContinuation { pending = $0; Self.calls.append(self) }
    }
    func invalidate() { invalidated = true }
    func finish(_ result: Result<Bool, any Error>) { let done = pending!; pending = nil; done.resume(with: result) }
}

@MainActor class UIScene: NSObject {
    static let didEnterBackgroundNotification = Notification.Name("TestSceneBackground")
}
@MainActor final class UIWindowScene: UIScene { var windows: [UIWindow] = [] }
@MainActor final class UIApplication {
    static let shared = UIApplication()
    var connectedScenes: [UIScene] = [UIWindowScene()]
}
@MainActor class UIView {
    var backgroundColor: UIColor?
    var layouts = 0
    func setNeedsLayout() {}
    func layoutIfNeeded() { layouts += 1 }
    static func performWithoutAnimation(_ body: () -> Void) { body() }
}
@MainActor class UIViewController { let view = UIView() }
@MainActor final class UIHostingController<Content>: UIViewController {
    var rootView: Content
    init(rootView: Content) { self.rootView = rootView }
}
struct UIColor { init(_ value: Int) {}; static let clear = UIColor(0) }
extension Double { static var alert: Double { 2000 }; static var normal: Double { 0 } }
@MainActor final class UIWindow {
    let windowScene: UIWindowScene?
    var windowLevel = 0.0
    var backgroundColor: UIColor?
    var rootViewController: UIViewController?
    var isHidden = true
    var isKey = false
    init(windowScene: UIWindowScene) { self.windowScene = windowScene; windowScene.windows.append(self) }
    func makeKey() { windowScene?.windows.forEach { $0.isKey = false }; isKey = true }
}
@MainActor struct LockLayer { let lock: LockController }
@MainActor @Observable final class UnlockRevealState { var began: Date? }
@MainActor struct UnlockReveal { let state: UnlockRevealState; let finished: () -> Void }

// PRODUCTION CONTROLLER

@main struct Checks {
    @MainActor static func waitUntil(_ condition: () -> Bool) async {
        for _ in 0..<10_000 { if condition() { return }; await Task.yield() }
        fatalError("State did not settle")
    }
    @MainActor static func begin(_ lock: LockController) async -> LAContext {
        let count = LAContext.calls.count
        lock.phaseChanged(.active)
        precondition(!lock.presentation.showsControls)
        await waitUntil { LAContext.calls.count > count }
        precondition(lock.presentation == .authenticating && !lock.covered && lock.locked)
        return LAContext.calls.last!
    }
    @MainActor static func main() async {
        precondition(!LockPhase.waiting.showsControls && !LockPhase.authenticating.showsControls && LockPhase.retry.showsControls)
        let outcomes: [Result<Bool, any Error>] = [.success(true), .success(false),
            .failure(LAError(code:.userCancel)), .failure(LAError(code:.systemCancel)),
            .failure(LAError(code:.appCancel)), .failure(LAError(code:.authenticationFailed))]
        for (index,outcome) in outcomes.enumerated() {
            let lock = LockController()
            precondition(lock.presentation == .waiting && lock.locked)
            let attempt = await begin(lock)
            let count = LAContext.calls.count
            lock.phaseChanged(.inactive) // Face ID's own interruption
            precondition(!lock.covered && !lock.presentation.showsControls)
            lock.phaseChanged(.active)
            await lock.authenticate() // A repeated trigger must not start a second attempt.
            precondition(LAContext.calls.count == count)
            attempt.finish(outcome)
            await waitUntil { lock.presentation != .authenticating }
            precondition(lock.locked == (index != 0))
            precondition(lock.presentation.showsControls == (index != 0))
            precondition(lock.failure == (index == 5 ? S.unlockFailed : nil))

            // Repeat the complete background/return sequence after each authentication result.
            lock.phaseChanged(.background)
            precondition(lock.covered && lock.locked && lock.presentation == .waiting)
            let replay = await begin(lock)
            replay.finish(.success(true))
            await waitUntil { !lock.locked }
            precondition(!lock.showing && !lock.presentation.showsControls)
        }

        // A late result from an invalidated attempt cannot affect the new foreground attempt.
        for lateResult in [Result<Bool, any Error>.success(true), .success(false), .failure(LAError(code:.appCancel))] {
            let lock = LockController()
            let old = await begin(lock)
            lock.phaseChanged(.background)
            precondition(old.invalidated && lock.presentation == .waiting)
            let current = await begin(lock)
            old.finish(lateResult)
            for _ in 0..<10 { await Task.yield() }
            precondition(lock.locked && lock.presentation == .authenticating && !lock.presentation.showsControls)
            current.finish(.success(false))
            await waitUntil { lock.presentation == .retry }
            precondition(lock.locked)
        }

        // Background can arrive before the automatic authentication task even starts.
        let queued = LockController()
        let queuedCount = LAContext.calls.count
        queued.phaseChanged(.active)
        queued.phaseChanged(.background)
        for _ in 0..<10 { await Task.yield() }
        precondition(LAContext.calls.count == queuedCount && queued.covered && queued.presentation == .waiting)
        let returned = await begin(queued)
        returned.finish(.success(true))
        await waitUntil { !queued.locked }

        // Every prompt can make the scene inactive; none should cover an unlocked page.
        for enabled in [false,true] {
            UserDefaults.standard.lockEnabled = enabled
            let lock = LockController()
            if enabled {
                let attempt = await begin(lock); attempt.finish(.success(true))
                await waitUntil { !lock.locked }
            } else { lock.phaseChanged(.active) }
            for _ in ["microphone","speech","local network","notifications"] {
                lock.phaseChanged(.inactive)
                precondition(!lock.covered && !lock.showing)
                lock.phaseChanged(.active)
                precondition(!lock.showing)
            }
            // Native notification wiring, immediate visibility and forced layout, with UIKit doubles.
            let scene = UIApplication.shared.connectedScenes[0] as! UIWindowScene
            let window = scene.windows.last { $0.windowLevel == .alert + 1 }!
            let layouts = window.rootViewController!.view.layouts
            NotificationCenter.default.post(name:UIScene.didEnterBackgroundNotification,object:scene)
            precondition(lock.covered == enabled && lock.showing == enabled && window.isHidden == !enabled)
            precondition(window.rootViewController!.view.layouts == layouts + (enabled ? 1 : 0))
        }
        UserDefaults.standard.lockEnabled = true
        LAContext.available = false
        let unavailable = LockController()
        unavailable.phaseChanged(.active); unavailable.phaseChanged(.inactive); unavailable.phaseChanged(.background)
        await unavailable.authenticate()
        precondition(!unavailable.showing && !unavailable.covered && !unavailable.locked)
        LAContext.available = true
        let scene = UIWindowScene()
        UIApplication.shared.connectedScenes = [scene]
        let base = UIWindow(windowScene: scene); base.isHidden = false; base.makeKey()
        let revealLock = LockController(); revealLock.attach()
        let coverWindow = scene.windows.first { $0.windowLevel == .alert + 1 }!
        let revealWindow = scene.windows.last!
        let host = revealWindow.rootViewController as! UIHostingController<UnlockReveal>
        precondition(!coverWindow.isHidden && host.rootView.state.began == nil && !revealLock.revealing)
        let attempt = await begin(revealLock)
        precondition(host.rootView.state.began == nil, "Reveal started while the lock was visible")
        attempt.finish(.success(true))
        await waitUntil { !revealLock.locked }
        precondition(coverWindow.isHidden && host.rootView.state.began != nil && revealLock.revealing)
        precondition(revealWindow.isKey && !base.isKey)
        revealLock.phaseChanged(.inactive)
        precondition(revealLock.revealing && !revealLock.covered, "A temporary alert must not raise a cover")
        revealLock.phaseChanged(.background)
        precondition(!coverWindow.isHidden && revealWindow.isHidden && !revealLock.revealing)
        let nextWindow = scene.windows.last!
        let nextHost = nextWindow.rootViewController as! UIHostingController<UnlockReveal>
        precondition(nextHost.rootView.state.began == nil)
        host.rootView.finished()
        precondition(!nextWindow.isHidden && revealLock.showing, "A stale completion removed the new cover")
        let next = await begin(revealLock)
        next.finish(.success(true)); await waitUntil { !revealLock.locked }
        nextHost.rootView.finished()
        precondition(nextWindow.isHidden && !revealLock.revealing && base.isKey)
        revealLock.phaseChanged(.inactive); revealLock.phaseChanged(.active)
        precondition(!revealLock.revealing && !revealLock.showing, "An alert must not replay a finished reveal")
        revealLock.phaseChanged(.background)
        UserDefaults.standard.lockEnabled = false
        revealLock.phaseChanged(.active)
        precondition(!revealLock.showing && !revealLock.revealing && scene.windows.last!.isHidden && base.isKey)
        precondition(UnlockMotion.duration == 0.2)
        for (elapsed, expected) in [(-1.0,1.0),(0,1),(0.05,0.75),(0.1,0.5),(0.15,0.25),(0.2,0),(1,0)] {
            precondition(abs(UnlockMotion.opacity(elapsed: elapsed) - expected) < 1e-12)
        }
        print("PASS: production lock states: cold launch, Replay/return, success/false/cancels/error, duplicate triggers, stale results, prompts on/off, background notification/layout, unavailable auth")
        print("PASS: product fade: held until lock window hides, key window restored, background cancels/rearms, stale completion ignored, inactive alert does not interrupt/replay, disabling the lock removes a prepared reveal")
        print("PASS: actual reveal opacity: the same 200ms fade for everyone, clamped endpoints and quarter-duration samples")
    }
}
