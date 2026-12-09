import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  AgentMonitorHooksResult,
  AgentMonitorHooksWarning,
} from "../../shared/contracts.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import { getOtlpReceiverState } from "../telemetry/otlp-receiver-state.js";
import { getCodexConfigPath } from "../util/codex-home-paths.js";
import { getElectronApp } from "../util/electron-main-module.js";
import {
  createPersistentStore,
  type PersistentStore,
} from "../util/persistent-store.js";
import {
  createAgentMonitorHooksLifecycle,
  HOOK_TYPES,
  installAgentMonitorHooks,
  isClaudeEntry,
  makeClaudeHookEntry,
  uninstallAgentMonitorHooks,
} from "./agent-monitor-hooks-core.js";
import { resolveAgentMonitorHookPaths } from "./agent-monitor-path.js";
import { isClaudeLiveHookEnabled } from "./claude-live-hook-flag.js";

const TAG = "agent-monitor-hooks";

type HooksFlagStore = {
  enabled: boolean;
};

export type AgentMonitorHooksStoreOptions = {
  cwd?: string;
};

let flagStoreCwd: string | undefined;
let flagStore: PersistentStore<HooksFlagStore> | null = null;
function store(): PersistentStore<HooksFlagStore> {
  flagStore ??= createPersistentStore<HooksFlagStore>({
    name: "agent-monitor-hooks",
    cwd: flagStoreCwd,
  });
  return flagStore;
}

export function configureAgentMonitorHooksStore(
  options: AgentMonitorHooksStoreOptions
): void {
  flagStoreCwd = options.cwd;
  flagStore = null;
}

export function isAgentMonitorHooksEnabled(): boolean {
  return lifecycle.isAgentMonitorHooksEnabled();
}

function claudeSettingsPath(): string {
  const home = process.env.CLAUDE_HOME || path.join(os.homedir(), ".claude");
  return path.join(home, "settings.json");
}

function userDataHandlerPath(): string {
  return path.join(
    getElectronApp(TAG).getPath("userData"),
    "agent-monitor",
    "hook-handler.js"
  );
}

function refreshHandlerCopy(): string {
  const { hooksDir } = resolveAgentMonitorHookPaths();
  const src = path.join(hooksDir, "hook-handler.js");
  if (!existsSync(src)) {
    throw new Error(`hook-handler.js not found at ${src}`);
  }
  const dest = userDataHandlerPath();
  mkdirSync(path.dirname(dest), { recursive: true });
  const srcContent = readFileSync(src);
  if (!(existsSync(dest) && readFileSync(dest).equals(srcContent))) {
    copyFileSync(src, dest);
  }
  return dest;
}

function installHooks(): AgentMonitorHooksWarning[] {
  const handler = refreshHandlerCopy();
  const result = installAgentMonitorHooks({
    file: claudeSettingsPath(),
    hookTypes: HOOK_TYPES,
    isOurEntry: isClaudeEntry,
    makeEntry: (hookType) =>
      makeClaudeHookEntry(process.execPath, handler, hookType),
    codexConfigFile: getCodexConfigPath(),
    receiverState: getOtlpReceiverState(),
  });
  gatewayLog.info(
    TAG,
    `installed/repaired ${HOOK_TYPES.length} Claude Code hooks -> ${handler}`
  );
  return result.warnings;
}

function uninstallHooks(): AgentMonitorHooksWarning[] {
  const result = uninstallAgentMonitorHooks({
    file: claudeSettingsPath(),
    isOurEntry: isClaudeEntry,
    codexConfigFile: getCodexConfigPath(),
  });
  gatewayLog.info(
    TAG,
    `removed ${result.removed} Claude Code hook entr${result.removed === 1 ? "y" : "ies"}`
  );
  return result.warnings;
}

export function setAgentMonitorHooksEnabled(
  enabled: boolean
): AgentMonitorHooksResult {
  return lifecycle.setAgentMonitorHooksEnabled(enabled);
}

export function syncAgentMonitorHooksOnBoot(): void {
  lifecycle.syncAgentMonitorHooksOnBoot();
}

function logWarning(warning: AgentMonitorHooksWarning): void {
  gatewayLog.warn(
    TAG,
    `${warning.code} for ${warning.path}: ${warning.message}`
  );
}

const lifecycle = createAgentMonitorHooksLifecycle({
  getEnabled: () => store().get("enabled", false) === true,
  setEnabled: (enabled) => store().set("enabled", enabled),
  isHookPathEnabled: isClaudeLiveHookEnabled,
  installHooks,
  uninstallHooks,
  onWarning: logWarning,
  onError: (message) => gatewayLog.error(TAG, message),
  onBootRepairError: (message) => gatewayLog.warn(TAG, message),
});
