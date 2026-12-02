#!/usr/bin/env node
// Starts Yogurt's own MCP helper, the program inside the installed app, with this process's input and output
// handed straight to it. Without Yogurt it answers as the same server would, and each tool says to install it.
import { spawn } from "node:child_process";
import { findHelper } from "../src/find.mjs";
import { DOWNLOAD, serve } from "../src/offline.mjs";

const offline = (said) => serve(process.stdin, process.stdout, said);

const helper = findHelper();
if (!helper) {
  offline(
    process.env.YOGURT_MCP_HELPER &&
      `YOGURT_MCP_HELPER is set to ${process.env.YOGURT_MCP_HELPER}, and there is no program there. Remove it to use the installed Yogurt, then restart this app.`,
  );
} else {
  // it never started, so nothing was read from the AI app yet
  const broken = () =>
    offline(
      `Yogurt's helper at ${helper} couldn't be started. Installing Yogurt again from ${DOWNLOAD} should fix it. Then restart this app.`,
    );
  try {
    const child = spawn(helper, process.argv.slice(2), {
      stdio: "inherit",
      windowsHide: true,
    });
    child.on("error", broken);
    child.on("exit", (code) => process.exit(code ?? 1));
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
      process.on(signal, () => child.kill(signal));
  } catch {
    // some failures to start are thrown, others arrive as "error"
    broken();
  }
}
