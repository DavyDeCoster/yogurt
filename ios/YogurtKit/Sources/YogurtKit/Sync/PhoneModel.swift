import Darwin
import Foundation

/// A model identifier, not the person's device name. The desktop supplies the marketing name.
func phoneModelIdentifier(environment: [String: String] = ProcessInfo.processInfo.environment) -> String {
    if let simulated = environment["SIMULATOR_MODEL_IDENTIFIER"], !simulated.isEmpty { return simulated }
    var system = utsname()
    guard uname(&system) == 0 else { return "" }
    return withUnsafeBytes(of: &system.machine) { bytes in
        String(decoding: bytes.prefix { $0 != 0 }, as: UTF8.self)
    }
}
