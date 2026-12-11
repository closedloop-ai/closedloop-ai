import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app } from "electron";

import { gatewayLog } from "../logging/gateway-logger.js";
import { STATUSLINE_SCRIPT_FILENAME } from "./statusline-capture-install-core.js";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const TAG = "statusline-capture-path";

export function resolveStatuslineScriptPath(): string {
  const dir = resolveStatuslineDir();
  return path.join(dir, STATUSLINE_SCRIPT_FILENAME);
}

function resolveStatuslineDir(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, "statusline");
  }

  const cwd = process.cwd();
  const candidates = [
    path.join(cwd, "resources", "statusline"),
    path.join(cwd, "apps", "desktop", "resources", "statusline"),
    path.join(currentDir, "..", "..", "resources", "statusline"),
  ];
  for (const candidate of candidates) {
    if (existsSync(path.join(candidate, STATUSLINE_SCRIPT_FILENAME))) {
      return candidate;
    }
  }
  gatewayLog.warn(
    TAG,
    `unable to locate statusline capture script; defaulting to ${candidates[0]}`
  );
  return candidates[0];
}
