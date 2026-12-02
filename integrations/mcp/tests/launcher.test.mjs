import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { findHelper, helperPlaces, profileFolder } from "../src/find.mjs";
import { answers, DOWNLOAD } from "../src/offline.mjs";

const here = (file) => fileURLToPath(new URL(file, import.meta.url));
const copy = JSON.parse(readFileSync(here("../tools.json"), "utf8"));

// Runs the launcher, sends each message, and gives back the answers and how it ended.
function launch(env, messages, args = []) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [here("../bin/yogurt-mcp.mjs"), ...args],
      { env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "inherit"] },
    );
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.on("error", reject);
    child.on("exit", (code) =>
      resolve({
        code,
        replies: out
          .trim()
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line)),
      }),
    );
    for (const message of messages)
      child.stdin.write(
        (typeof message === "string" ? message : JSON.stringify(message)) + "\n",
      );
    child.stdin.end();
  });
}
const rpc = (id, method, params) => ({ jsonrpc: "2.0", id, method, params });
const nowhere = { YOGURT_MCP_HELPER: here("no-such-helper") };

test("a Mac: Yogurt in Applications, then the person's own Applications", () => {
  assert.deepEqual(helperPlaces("darwin", {}, "/Users/sam"), [
    "/Applications/Yogurt.app/Contents/Resources/bin/yogurt-mcp",
    "/Users/sam/Applications/Yogurt.app/Contents/Resources/bin/yogurt-mcp",
  ]);
});

test("Windows: where Yogurt last said it is installed, then the usual folder", () => {
  const env = {
    APPDATA: "C:\\Users\\sam\\AppData\\Roaming",
    LOCALAPPDATA: "C:\\Users\\sam\\AppData\\Local",
  };
  const read = (file) =>
    file === "C:\\Users\\sam\\AppData\\Roaming\\Yogurt\\mcp-launch"
      ? "D:\\Apps\\Yogurt\\Yogurt.exe\n"
      : undefined;
  assert.deepEqual(helperPlaces("win32", env, "C:\\Users\\sam", read), [
    "D:\\Apps\\Yogurt\\resources\\bin\\yogurt-mcp.exe",
    "C:\\Users\\sam\\AppData\\Local\\Programs\\Yogurt\\resources\\bin\\yogurt-mcp.exe",
  ]);
  assert.deepEqual(helperPlaces("win32", env, "C:\\Users\\sam", () => undefined), [
    "C:\\Users\\sam\\AppData\\Local\\Programs\\Yogurt\\resources\\bin\\yogurt-mcp.exe",
  ]);
});

test("Linux: the copy the AppImage leaves in the profile folder", () => {
  assert.deepEqual(helperPlaces("linux", {}, "/home/sam"), [
    "/home/sam/.config/Yogurt/bin/yogurt-mcp",
  ]);
  assert.deepEqual(
    helperPlaces("linux", { XDG_CONFIG_HOME: "/data/config" }, "/home/sam"),
    ["/data/config/Yogurt/bin/yogurt-mcp"],
  );
});

test("the profile folder follows YOGURT_USER_DATA, like the helper", () => {
  const env = { YOGURT_USER_DATA: "/tmp/profile" };
  assert.equal(profileFolder("darwin", env, "/Users/sam"), "/tmp/profile");
  assert.deepEqual(helperPlaces("linux", env, "/home/sam"), [
    "/tmp/profile/bin/yogurt-mcp",
  ]);
});

test("the first place with a program wins, and YOGURT_MCP_HELPER replaces them all", () => {
  const second = "/Users/sam/Applications/Yogurt.app/Contents/Resources/bin/yogurt-mcp";
  const find = (env, there) =>
    findHelper({
      platform: "darwin",
      env,
      home: "/Users/sam",
      runs: (file) => there.includes(file),
    });
  assert.equal(find({}, [second]), second);
  assert.equal(find({}, []), undefined);
  assert.equal(find({ YOGURT_MCP_HELPER: "/opt/helper" }, ["/opt/helper", second]), "/opt/helper");
  assert.equal(find({ YOGURT_MCP_HELPER: "/opt/helper" }, [second]), undefined);
});

test("with Yogurt installed, the helper gets the arguments, the messages and the last word", async () => {
  const { code, replies } = await launch(
    { YOGURT_MCP_HELPER: process.execPath },
    [
      rpc(1, "initialize", {}),
      rpc(2, "tools/call", { name: "search" }),
      rpc(3, "quit"),
    ],
    [here("stub-helper.mjs"), "--flag"],
  );
  assert.deepEqual(replies.map((reply) => reply.result), [
    { serverInfo: { name: "stub" }, args: ["--flag"] },
    { content: [{ type: "text", text: "stub ran search" }] },
  ]);
  assert.equal(code, 7);
});

test("without Yogurt it still answers as Yogurt's server, with the app's own tool list", async () => {
  const { code, replies } = await launch(nowhere, [
    rpc(1, "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1" } }),
    { jsonrpc: "2.0", method: "notifications/initialized" },
    rpc(2, "tools/list"),
    rpc(3, "ping"),
    rpc(4, "resources/list"),
    "{not json",
  ]);
  const { version } = JSON.parse(readFileSync(here("../package.json"), "utf8"));
  assert.deepEqual(replies, [
    { jsonrpc: "2.0", id: 1, result: { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "yogurt", title: "Yogurt", version }, instructions: copy.instructions } },
    { jsonrpc: "2.0", id: 2, result: { tools: copy.tools } },
    { jsonrpc: "2.0", id: 3, result: {} },
    { jsonrpc: "2.0", id: 4, error: { code: -32601, message: "Yogurt doesn't do resources/list" } },
    { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Not JSON" } },
  ]);
  assert.equal(code, 0);
});

test("without Yogurt every tool says to install it, with the link", async () => {
  const { replies } = await launch(nowhere, [
    rpc(1, "tools/call", { name: "search", arguments: { query: "budget" } }),
  ]);
  const [{ result }] = replies;
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /YOGURT_MCP_HELPER is set to .*no-such-helper/);
  const plain = answers()(rpc(2, "tools/call", { name: "ask" })).result;
  assert.equal(plain.isError, true);
  assert.match(plain.content[0].text, /isn't installed/);
  assert.ok(plain.content[0].text.includes(DOWNLOAD));
});

test("a version the app doesn't speak gets its newest", () => {
  const { protocolVersion } = answers()(rpc(1, "initialize", { protocolVersion: "2099-01-01" })).result;
  assert.equal(protocolVersion, copy.protocolVersions[0]);
});

test("a helper that can't be started leaves a working server that says so", { skip: process.platform === "win32" }, async () => {
  // marked as a program, but nothing the computer can run
  const dir = mkdtempSync(join(tmpdir(), "yogurt-mcp-test-"));
  const broken = join(dir, "yogurt-mcp");
  writeFileSync(broken, "\u0000not a program", { mode: 0o755 });
  try {
    const { replies } = await launch({ YOGURT_MCP_HELPER: broken }, [
      rpc(1, "initialize", {}),
      rpc(2, "tools/call", { name: "search" }),
    ]);
    assert.equal(replies[0].result.serverInfo.name, "yogurt");
    assert.match(replies[1].result.content[0].text, /couldn't be started/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
