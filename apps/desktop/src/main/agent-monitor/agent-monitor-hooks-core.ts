import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

import type {
  AgentMonitorHooksResult,
  AgentMonitorHooksWarning,
} from "../../shared/contracts.js";
import {
  type CodexOtelConfigInput,
  installCodexOtelConfig,
  uninstallCodexOtelConfig,
} from "../telemetry/codex-otel-config-core.js";

export const CLAUDE_HANDLER_FILENAME = "hook-handler.js";

export const HOOKS_WITH_MATCHER = [
  "PreToolUse",
  "PostToolUse",
  "Stop",
  "SubagentStop",
  "Notification",
] as const;
export const HOOKS_WITHOUT_MATCHER = [
  "SessionStart",
  "SessionEnd",
  "UserPromptSubmit",
] as const;
export const HOOK_TYPES = [...HOOKS_WITH_MATCHER, ...HOOKS_WITHOUT_MATCHER];

function commandReferences(entry: unknown, filename: string): boolean {
  if (!entry || typeof entry !== "object") {
    return false;
  }
  const e = entry as {
    command?: unknown;
    hooks?: Array<{ command?: unknown }>;
  };
  const haystack = (s: unknown) =>
    typeof s === "string" &&
    (s.includes(`/${filename}"`) ||
      s.includes(`/${filename} `) ||
      s.includes(`\\${filename}"`) ||
      s.includes(`\\${filename} `));
  if (haystack(e.command)) {
    return true;
  }
  if (Array.isArray(e.hooks)) {
    return e.hooks.some((h) => haystack(h?.command));
  }
  return false;
}

export function isClaudeEntry(entry: unknown): boolean {
  return commandReferences(entry, CLAUDE_HANDLER_FILENAME);
}

export function makeHookCommand(
  execPath: string,
  handler: string,
  hookType: string
): string {
  return `ELECTRON_RUN_AS_NODE=1 "${execPath}" "${handler}" ${JSON.stringify(hookType)}`;
}

export function makeClaudeHookEntry(
  execPath: string,
  handler: string,
  hookType: string
): Record<string, unknown> {
  const entry: Record<string, unknown> = {
    hooks: [
      {
        type: "command",
        command: makeHookCommand(execPath, handler, hookType),
      },
    ],
  };
  if ((HOOKS_WITH_MATCHER as readonly string[]).includes(hookType)) {
    entry.matcher = "*";
  }
  return entry;
}

export function readSettingsFile(file: string): Record<string, unknown> {
  if (!existsSync(file)) {
    return {};
  }
  return JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
}

export function writeSettingsFile(file: string, settings: unknown): void {
  const dir = path.dirname(file);
  mkdirSync(dir, { recursive: true });
  const tempFile = path.join(
    dir,
    `${path.basename(file)}.${process.pid}.${Date.now()}.tmp`
  );
  writeFileSync(tempFile, `${JSON.stringify(settings, null, 2)}\n`, "utf8");
  renameSync(tempFile, file);
}

export type ApplyHooksInput = {
  file: string;
  hookTypes: readonly string[];
  isOurEntry: (entry: unknown) => boolean;
  makeEntry: (hookType: string) => Record<string, unknown>;
};

export function applyHookInstall(input: ApplyHooksInput): {
  installed: number;
  repaired: number;
} {
  const settings = readSettingsFile(input.file);
  const hooks = (settings.hooks ??= {}) as Record<string, unknown[]>;
  let installed = 0;
  let repaired = 0;
  let changed = false;

  for (const hookType of input.hookTypes) {
    const list = (hooks[hookType] ??= []);
    const idx = list.findIndex(input.isOurEntry);
    const entry = input.makeEntry(hookType);
    if (idx >= 0) {
      if (!isDeepStrictEqual(list[idx], JSON.parse(JSON.stringify(entry)))) {
        list[idx] = entry;
        repaired += 1;
        changed = true;
      }
    } else {
      list.push(entry);
      installed += 1;
      changed = true;
    }
  }
  if (changed) {
    writeSettingsFile(input.file, settings);
  }
  return { installed, repaired };
}

export type ApplyUninstallInput = {
  file: string;
  isOurEntry: (entry: unknown) => boolean;
  hookTypes?: readonly string[];
};

export function applyHookUninstall(input: ApplyUninstallInput): {
  removed: number;
} {
  if (!existsSync(input.file)) {
    return { removed: 0 };
  }
  const settings = readSettingsFile(input.file);
  const hooks = settings.hooks as Record<string, unknown[]> | undefined;
  if (!hooks) {
    return { removed: 0 };
  }
  let removed = 0;
  for (const hookType of input.hookTypes ?? Object.keys(hooks)) {
    const list = hooks[hookType];
    if (!Array.isArray(list)) {
      continue;
    }
    const kept = list.filter((e) => {
      const ours = input.isOurEntry(e);
      if (ours) {
        removed += 1;
      }
      return !ours;
    });
    if (kept.length > 0) {
      hooks[hookType] = kept;
    } else {
      delete hooks[hookType];
    }
  }
  if (removed === 0) {
    return { removed };
  }
  if (Object.keys(hooks).length === 0) {
    settings.hooks = undefined;
  }
  writeSettingsFile(input.file, settings);
  return { removed };
}

export type InstallAgentMonitorHooksInput = ApplyHooksInput & {
  codexConfigFile: string;
  receiverState: CodexOtelConfigInput["receiverState"];
  codexFs?: CodexOtelConfigInput["fs"];
  codexNow?: CodexOtelConfigInput["now"];
};

export type InstallAgentMonitorHooksResult = {
  installed: number;
  repaired: number;
  warnings: AgentMonitorHooksWarning[];
};

export function installAgentMonitorHooks(
  input: InstallAgentMonitorHooksInput
): InstallAgentMonitorHooksResult {
  const claudeResult = applyHookInstall(input);
  const codexResult = installCodexOtelConfig({
    file: input.codexConfigFile,
    receiverState: input.receiverState,
    fs: input.codexFs,
    now: input.codexNow,
  });
  return {
    ...claudeResult,
    warnings: codexResult.warnings ?? [],
  };
}

export type UninstallAgentMonitorHooksInput = ApplyUninstallInput & {
  codexConfigFile: string;
  codexFs?: CodexOtelConfigInput["fs"];
};

export type UninstallAgentMonitorHooksResult = {
  removed: number;
  warnings: AgentMonitorHooksWarning[];
};

export function uninstallAgentMonitorHooks(
  input: UninstallAgentMonitorHooksInput
): UninstallAgentMonitorHooksResult {
  const claudeResult = applyHookUninstall(input);
  const codexResult = uninstallCodexOtelConfig({
    file: input.codexConfigFile,
    fs: input.codexFs,
  });
  return {
    ...claudeResult,
    warnings: codexResult.warnings ?? [],
  };
}

export type AgentMonitorHooksLifecycleInput = {
  getEnabled: () => boolean;
  setEnabled: (enabled: boolean) => void;
  installHooks: () => AgentMonitorHooksWarning[];
  uninstallHooks: () => AgentMonitorHooksWarning[];
  onWarning: (warning: AgentMonitorHooksWarning) => void;
  onError: (message: string) => void;
  onBootRepairError: (message: string) => void;
  isHookPathEnabled?: () => boolean;
};

export function createAgentMonitorHooksLifecycle(
  input: AgentMonitorHooksLifecycleInput
): {
  isAgentMonitorHooksEnabled: () => boolean;
  setAgentMonitorHooksEnabled: (enabled: boolean) => AgentMonitorHooksResult;
  syncAgentMonitorHooksOnBoot: () => void;
} {
  const isHookPathEnabled = input.isHookPathEnabled ?? (() => true);
  const isAgentMonitorHooksEnabled = () =>
    isHookPathEnabled() && input.getEnabled() === true;

  return {
    isAgentMonitorHooksEnabled,
    setAgentMonitorHooksEnabled: (enabled) => {
      if (!isHookPathEnabled()) {
        return { ok: true, enabled: false };
      }
      try {
        const warnings = enabled
          ? input.installHooks()
          : input.uninstallHooks();
        logLifecycleWarnings(warnings, input.onWarning);
        input.setEnabled(enabled);
        return warnings.length > 0
          ? { ok: true, enabled, warnings }
          : { ok: true, enabled };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        input.onError(
          `failed to ${enabled ? "enable" : "disable"} hooks: ${message}`
        );
        return {
          ok: false,
          enabled: isAgentMonitorHooksEnabled(),
          error: message,
        };
      }
    },
    syncAgentMonitorHooksOnBoot: () => {
      if (!isHookPathEnabled()) {
        try {
          logLifecycleWarnings(input.uninstallHooks(), input.onWarning);
        } catch (error) {
          input.onBootRepairError(
            `boot hook uninstall failed: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        }
        return;
      }
      if (!isAgentMonitorHooksEnabled()) {
        return;
      }
      try {
        logLifecycleWarnings(input.installHooks(), input.onWarning);
      } catch (error) {
        input.onBootRepairError(
          `boot hook repair failed: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    },
  };
}

function logLifecycleWarnings(
  warnings: AgentMonitorHooksWarning[],
  onWarning: (warning: AgentMonitorHooksWarning) => void
): void {
  for (const warning of warnings) {
    onWarning(warning);
  }
}

export function hasOwnedHookEntry(input: ApplyUninstallInput): boolean {
  let hooks: unknown;
  try {
    hooks = readSettingsFile(input.file).hooks;
  } catch {
    return false;
  }
  const byEvent = new Map(Object.entries(hooks ?? {}));
  return (input.hookTypes ?? [...byEvent.keys()]).some((hookType) => {
    const list: unknown = byEvent.get(hookType);
    return Array.isArray(list) && list.some(input.isOurEntry);
  });
}
