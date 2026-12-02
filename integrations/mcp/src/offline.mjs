import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const read = (file) =>
  JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8"));

export const DOWNLOAD = "https://yogurt.so";
export const NOT_INSTALLED = `Yogurt isn't installed on this computer, or hasn't been opened yet, so there are no meetings to read. Yogurt is a free app that records meetings and writes the notes on the person's own computer. They can download it at ${DOWNLOAD}, open it, and turn on Settings, AI apps. Then restart this app.`;

// What Yogurt itself says and lists (tools.json is written from the app's own definitions), for a computer
// without Yogurt: an AI app or a directory still sees a working server, and every tool says what is missing.
export function answers(said = NOT_INSTALLED) {
  const copy = read("../tools.json");
  const { version } = read("../package.json");
  return (message) => {
    const ok = (result) => ({ jsonrpc: "2.0", id: message.id, result });
    const fail = (code, text) => ({
      jsonrpc: "2.0",
      id: message?.id ?? null,
      error: { code, message: text },
    });
    if (message?.jsonrpc !== "2.0" || typeof message.method !== "string")
      return fail(-32600, "Not a JSON-RPC request");
    // a notification: nothing comes back
    if (message.id === undefined) return null;
    switch (message.method) {
      case "initialize": {
        const asked = message.params?.protocolVersion;
        return ok({
          protocolVersion: copy.protocolVersions.includes(asked)
            ? asked
            : copy.protocolVersions[0],
          capabilities: { tools: {} },
          serverInfo: { name: "yogurt", title: "Yogurt", version },
          instructions: copy.instructions,
        });
      }
      case "ping":
        return ok({});
      case "tools/list":
        return ok({ tools: copy.tools });
      case "tools/call":
        return ok({ content: [{ type: "text", text: said }], isError: true });
      default:
        return fail(-32601, `Yogurt doesn't do ${message.method}`);
    }
  };
}

// One JSON message a line, in and out, until the AI app closes its end.
export function serve(input, output, said) {
  const answer = answers(said);
  createInterface({ input }).on("line", (line) => {
    if (!line.trim()) return;
    let reply;
    try {
      reply = answer(JSON.parse(line));
    } catch {
      reply = {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Not JSON" },
      };
    }
    if (reply) output.write(JSON.stringify(reply) + "\n");
  });
}
