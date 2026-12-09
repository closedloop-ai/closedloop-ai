import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gatewayLog } from "../logging/gateway-logger.js";
import { getElectronApp } from "../util/electron-main-module.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TAG = "agent-monitor-path";

export type AgentMonitorHookPaths = {
  hooksDir: string;
};

export function resolveAgentMonitorHookPaths(): AgentMonitorHookPaths {
  return { hooksDir: resolveHooksDir() };
}

function resolveHooksDir(): string {
  if (getElectronApp(TAG).isPackaged) {
    return path.join(process.resourcesPath, "hooks");
  }

  const cwd = process.cwd();
  const candidates = [
    path.join(cwd, "resources", "hooks"),
    path.join(cwd, "apps", "desktop", "resources", "hooks"),
    path.join(__dirname, "..", "..", "resources", "hooks"),
  ];
  for (const candidate of candidates) {
    if (existsSync(path.join(candidate, "hook-handler.js"))) {
      return candidate;
    }
  }
  gatewayLog.warn(
    TAG,
    `unable to locate hook handler scripts; defaulting to ${candidates[0]}`
  );
  return candidates[0];
}
