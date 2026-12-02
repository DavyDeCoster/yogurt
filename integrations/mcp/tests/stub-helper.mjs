// Stands in for the helper inside the installed app: answers as "stub", and says what it was started with.
import { createInterface } from "node:readline";

createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "quit") process.exit(7);
  const result =
    message.method === "initialize"
      ? { serverInfo: { name: "stub" }, args: process.argv.slice(2) }
      : { content: [{ type: "text", text: `stub ran ${message.params?.name}` }] };
  process.stdout.write(
    JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\n",
  );
});
