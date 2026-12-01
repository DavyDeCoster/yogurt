import Foundation
import Testing
@testable import YogurtKit

@Suite struct PhoneModelTests {
    @Test func simulatorUsesItsRepresentedDevice() {
        #expect(phoneModelIdentifier(environment: ["SIMULATOR_MODEL_IDENTIFIER": "iPhone18,1"]) == "iPhone18,1")
        #expect(phoneModelIdentifier(environment: ["SIMULATOR_MODEL_IDENTIFIER": "iPhone999,1"]) == "iPhone999,1")
    }

    @Test func missingSimulatorIdentifierUsesHardware() {
        let hardware = phoneModelIdentifier(environment: [:])
        #expect(!hardware.isEmpty)
        #expect(!hardware.contains("\0"))
        #expect(phoneModelIdentifier(environment: ["SIMULATOR_MODEL_IDENTIFIER": ""]) == hardware)
    }
}
