import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { app } from "electron";
import Store from "electron-store";

import type { StatuslineCaptureResult } from "../../shared/session-limits-channel.js";
import {
  readSettingsFile,
  writeSettingsFile,
} from "../agent-monitor/agent-monitor-hooks-core.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import {
  planInstall,
  planUninstall,
  type StatusLineEntry,
} from "./statusline-capture-install-core.js";
import { resolveStatuslineScriptPath } from "./statusline-capture-path.js";

const TAG = "statusline-capture-install";

export type { StatuslineCaptureResult } from "../../shared/session-limits-channel.js";

type StatuslineCaptureStore = {
  enabled: boolean;
  backup: StatusLineEntry | null;
};

let flagStore: Store<StatuslineCaptureStore> | null = null;
function store(): Store<StatuslineCaptureStore> {
  flagStore ??= new Store<StatuslineCaptureStore>({
    name: "statusline-capture",
  });
  return flagStore;
}

export function isStatuslineCaptureEnabled(): boolean {
  return store().get("enabled", true) === true;
}

function claudeSettingsPath(): string {
  const home = process.env.CLAUDE_HOME || path.join(os.homedir(), ".claude");
  return path.join(home, "settings.json");
}

function userDataScriptPath(): string {
  return path.join(
    app.getPath("userData"),
    "statusline",
    "statusline-capture.js"
  );
}

function configPath(): string {
  return path.join(
    app.getPath("userData"),
    "statusline",
    "statusline-capture-config.json"
  );
}

function snapshotPath(): string {
  return statuslineSnapshotPath();
}

export function statuslineSnapshotPath(): string {
  return path.join(
    app.getPath("userData"),
    "session-limits",
    "statusline-snapshot.json"
  );
}

function refreshScriptCopy(): string {
  const src = resolveStatuslineScriptPath();
  if (!existsSync(src)) {
    throw new Error(`statusline-capture.js not found at ${src}`);
  }
  const dest = userDataScriptPath();
  mkdirSync(path.dirname(dest), { recursive: true });
  const srcContent = readFileSync(src);
  if (!(existsSync(dest) && readFileSync(dest).equals(srcContent))) {
    copyFileSync(src, dest);
  }
  return dest;
}

function makeStatuslineCommand(scriptCopy: string): string {
  return `CLOSEDLOOP_STATUSLINE_CONFIG=${JSON.stringify(configPath())} ELECTRON_RUN_AS_NODE=1 "${process.execPath}" "${scriptCopy}"`;
}

function installStatusLine(): void {
  const scriptCopy = refreshScriptCopy();
  const settings = readSettingsFile(claudeSettingsPath());
  const plan = planInstall({
    settings,
    storedBackup: store().get("backup", null),
    ourCommand: makeStatuslineCommand(scriptCopy),
  });

  writeSettingsFile(configPath(), {
    snapshotPath: snapshotPath(),
    wrappedCommand: plan.wrappedCommand,
  });
  writeSettingsFile(claudeSettingsPath(), plan.nextSettings);
  store().set("backup", plan.backupToStore);

  gatewayLog.info(
    TAG,
    `installed statusLine capture -> ${scriptCopy}${
      plan.wrappedCommand ? " (wrapping existing statusLine)" : ""
    }`
  );
}

function uninstallStatusLine(): void {
  const settings = readSettingsFile(claudeSettingsPath());
  const plan = planUninstall({
    settings,
    storedBackup: store().get("backup", null),
  });
  if (plan.removed) {
    writeSettingsFile(claudeSettingsPath(), plan.nextSettings);
  }
  store().set("backup", null);
  gatewayLog.info(
    TAG,
    plan.removed
      ? "removed statusLine capture (restored prior config)"
      : "statusLine capture not present; nothing to remove"
  );
}

export function setStatuslineCaptureEnabled(
  enabled: boolean
): StatuslineCaptureResult {
  try {
    if (enabled) {
      installStatusLine();
    } else {
      uninstallStatusLine();
    }
    store().set("enabled", enabled);
    return { ok: true, enabled };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    gatewayLog.error(
      TAG,
      `failed to ${enabled ? "enable" : "disable"} statusline capture: ${message}`
    );
    return { ok: false, enabled: isStatuslineCaptureEnabled(), error: message };
  }
}

export function syncStatuslineCaptureOnBoot(): void {
  if (!isStatuslineCaptureEnabled()) {
    return;
  }
  try {
    installStatusLine();
  } catch (error) {
    gatewayLog.warn(
      TAG,
      `boot statusline repair failed: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
}
