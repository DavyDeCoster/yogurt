// yogurt-mcp: what an AI app on this Mac (Claude, Cursor, …) starts to read Yogurt's meetings over MCP.
// It only passes messages: the AI app's stdin to Yogurt's socket in the profile folder, and Yogurt's answers to stdout.
// The MCP server itself is in the app (src/main/mcp). Yogurt not open: it is opened in the background first, unless
// the person quit it themselves (#147).
// Yogurt restarting (an update, Restart Yogurt) doesn't end the AI app's session: the helper waits for the new Yogurt,
// says the AI app's initialize again and keeps its answer to itself. An AI app never reconnects a helper that exited.
import Foundation

setvbuf(stdout, nil, _IONBF, 0)
// a write to a Yogurt that just went away fails instead of killing the helper
signal(SIGPIPE, SIG_IGN)
func fail(_ s: String) -> Never { FileHandle.standardError.write((s + "\n").data(using: .utf8)!); exit(1) }

let env = ProcessInfo.processInfo.environment
let profile = env["YOGURT_USER_DATA"] ?? (NSHomeDirectory() + "/Library/Application Support/Yogurt")
let path = profile + "/mcp.sock"
/// Yogurt leaves this in the profile when the person quits it, and removes it when they open it again (#147)
let quitMarker = profile + "/" + "quit-by-user"
func quitByPerson() -> Bool { FileManager.default.fileExists(atPath: quitMarker) }

func connectOnce() -> Int32? {
  let fd = socket(AF_UNIX, SOCK_STREAM, 0)
  if fd < 0 { return nil }
  var addr = sockaddr_un()
  addr.sun_family = sa_family_t(AF_UNIX)
  let bytes = Array(path.utf8)
  guard bytes.count < MemoryLayout.size(ofValue: addr.sun_path) else { fail("Yogurt's folder path is too long for its connection.") }
  withUnsafeMutableBytes(of: &addr.sun_path) { buf in for (i, b) in bytes.enumerated() { buf[i] = b }; buf[bytes.count] = 0 }
  let ok = withUnsafePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) } }
  if ok == 0 { return fd }
  close(fd); return nil
}

func writeAll(_ fd: Int32, _ bytes: ArraySlice<UInt8>) -> Bool {
  var off = bytes.startIndex
  while off < bytes.endIndex {
    let w = bytes.withUnsafeBufferPointer { write(fd, $0.baseAddress! + (off - bytes.startIndex), bytes.endIndex - off) }
    if w <= 0 { return false }
    off += w
  }
  return true
}

/// Yogurt's socket within tries half-seconds, unless the person quit it.
func waitForYogurt(tries: Int) -> Int32? {
  for _ in 0..<tries {
    if quitByPerson() { return nil }
    if let f = connectOnce() { return f }
    usleep(500_000)
  }
  return nil
}

var fd = connectOnce()
if fd == nil && env["YOGURT_MCP_NO_LAUNCH"] == nil {
  // the person quit Yogurt: an AI app doesn't bring it back until they open it themselves (#147)
  if quitByPerson() { fail("Yogurt is closed. Open Yogurt to use your meetings.") }
  // -g: in the background, so starting a chat never pulls Yogurt in front; --hidden: and Yogurt opens no window (#54)
  // --started-by=ai-app: and it watches for no calls until the person opens it (#147)
  let open = Process()
  open.executableURL = URL(fileURLWithPath: "/usr/bin/open")
  open.arguments = ["-g", "-b", "so.yogurt.app", "--args", "--hidden", "--started-by=ai-app"]
  try? open.run(); open.waitUntilExit()
  fd = waitForYogurt(tries: 60)
}
guard let first = fd else { fail("Yogurt isn't running, and it couldn't be opened. Open Yogurt, then try again.") }

// sock and initialize change together, under state
let state = NSCondition()
var sock = first
var initialize: [UInt8]?

// Yogurt's answers → stdout; Yogurt going away for good ends the helper
Thread.detachNewThread {
  var buf = [UInt8](repeating: 0, count: 65536)
  var current = first
  var skipLine = false
  while true {
    let n = read(current, &buf, buf.count)
    if n <= 0 {
      guard let next = waitForYogurt(tries: 120) else { exit(0) }
      state.lock()
      close(current)
      current = next
      sock = next
      if let line = initialize { skipLine = writeAll(next, line[...]) }
      state.broadcast()
      state.unlock()
      continue
    }
    var answer = buf[0..<n]
    if skipLine {
      guard let end = answer.firstIndex(of: 10) else { continue }
      answer = answer[(end + 1)...]
      skipLine = false
    }
    if !writeAll(1, answer) { exit(0) }
  }
}

// the AI app's messages → Yogurt, a whole line at a time so none is cut in two by a restart;
// the app closing stdin ends the session
var buf = [UInt8](repeating: 0, count: 65536)
var pending: [UInt8] = []
while true {
  let n = read(0, &buf, buf.count)
  if n <= 0 { state.lock(); shutdown(sock, SHUT_WR); state.unlock(); usleep(200_000); exit(0) }
  pending += buf[0..<n]
  var start = 0
  while let end = pending[start...].firstIndex(of: 10) {
    let line = pending[start...end]
    start = end + 1
    state.lock()
    if initialize == nil, let msg = try? JSONSerialization.jsonObject(with: Data(line)) as? [String: Any], msg["method"] as? String == "initialize" {
      initialize = Array(line)
    }
    while true {
      let current = sock
      if writeAll(current, line) { break }
      while sock == current { state.wait() }
    }
    state.unlock()
  }
  pending.removeFirst(start)
}
