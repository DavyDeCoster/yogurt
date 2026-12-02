import { accessSync, constants, readFileSync } from "node:fs";
import nodePath from "node:path";

// Where Yogurt keeps its own files, the same places its helper looks.
export function profileFolder(platform, env, home) {
  const path = platform === "win32" ? nodePath.win32 : nodePath.posix;
  if (env.YOGURT_USER_DATA) return env.YOGURT_USER_DATA;
  if (platform === "darwin")
    return path.join(home, "Library", "Application Support", "Yogurt");
  if (platform === "win32")
    return env.APPDATA ? path.join(env.APPDATA, "Yogurt") : undefined;
  return path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), "Yogurt");
}

// Every place the installed helper can be, most likely first.
export function helperPlaces(platform, env, home, read = readText) {
  const path = platform === "win32" ? nodePath.win32 : nodePath.posix;
  const profile = profileFolder(platform, env, home);
  if (platform === "darwin") {
    const inside = ["Yogurt.app", "Contents", "Resources", "bin", "yogurt-mcp"];
    return [
      path.join("/Applications", ...inside),
      path.join(home, "Applications", ...inside),
    ];
  }
  if (platform === "win32") {
    const inside = ["resources", "bin", "yogurt-mcp.exe"];
    // Yogurt writes where it was installed each time it opens, which covers a folder the person chose.
    const exe = profile && read(path.join(profile, "mcp-launch"))?.trim();
    return [
      exe && path.join(path.dirname(exe), ...inside),
      env.LOCALAPPDATA &&
        path.join(env.LOCALAPPDATA, "Programs", "Yogurt", ...inside),
    ].filter(Boolean);
  }
  // Linux: the AppImage mounts somewhere new each time, so Yogurt keeps a copy of the helper in its profile folder.
  return [path.join(profile, "bin", "yogurt-mcp")];
}

// YOGURT_MCP_HELPER, when set, is the only place looked at.
export function findHelper({
  platform = process.platform,
  env = process.env,
  home = env.HOME || env.USERPROFILE || "",
  runs = canRun,
  read = readText,
} = {}) {
  const places = env.YOGURT_MCP_HELPER
    ? [env.YOGURT_MCP_HELPER]
    : helperPlaces(platform, env, home, read);
  return places.find(runs);
}

function canRun(file) {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function readText(file) {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}
