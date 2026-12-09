import { statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export function getOpenCodeHome(): string {
  const raw = process.env.OPENCODE_DATA_DIR;
  if (raw?.trim()) {
    return raw.trim().replace(/^~(?=\/)/, os.homedir());
  }
  const home = os.homedir();
  if (process.platform === "win32") {
    return path.join(
      process.env.APPDATA || path.join(home, "AppData", "Roaming"),
      "opencode"
    );
  }
  return path.join(home, ".local", "share", "opencode");
}

export function getOpenCodeDbPath(home = getOpenCodeHome()): string {
  return path.join(home, "opencode.db");
}

export function getOpenCodeDbWatchFiles(): string[] {
  return ["opencode.db", "opencode.db-wal", "opencode.db-shm"];
}

export function listOpenCodeStoreFiles(home = getOpenCodeHome()): string[] {
  return getOpenCodeDbWatchFiles()
    .map((name) => path.join(home, name))
    .filter((filePath) => {
      try {
        statSync(filePath);
        return true;
      } catch (error) {
        return (error as NodeJS.ErrnoException).code !== "ENOENT";
      }
    });
}

export function getOpenCodeConfigHome(): string {
  const rawConfigDir = process.env.OPENCODE_CONFIG_DIR;
  if (rawConfigDir?.trim()) {
    return rawConfigDir.trim().replace(/^~(?=\/)/, os.homedir());
  }
  const rawConfig = process.env.OPENCODE_CONFIG;
  if (rawConfig?.trim()) {
    const expanded = rawConfig.trim().replace(/^~(?=\/)/, os.homedir());
    if (path.dirname(expanded) !== "." && isExistingFile(expanded)) {
      return path.dirname(expanded);
    }
  }
  const home = os.homedir();
  if (process.platform === "win32") {
    return path.join(
      process.env.APPDATA || path.join(home, "AppData", "Roaming"),
      "opencode"
    );
  }
  const xdgConfig = process.env.XDG_CONFIG_HOME;
  const configBase = xdgConfig?.trim()
    ? xdgConfig.trim().replace(/^~(?=\/)/, os.homedir())
    : path.join(home, ".config");
  return path.join(configBase, "opencode");
}

function isExistingFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/**
 * The `opencode.json` a write lands in: the file `OPENCODE_CONFIG` names when it
 * is set, since opencode loads that file itself, and `<config home>/opencode.json`
 * otherwise (ISS-13460 review).
 */
export function getOpenCodeConfigFile(): string {
  const rawConfig = process.env.OPENCODE_CONFIG;
  if (rawConfig?.trim()) {
    return rawConfig.trim().replace(/^~(?=\/)/, os.homedir());
  }
  return path.join(getOpenCodeConfigHome(), "opencode.json");
}
