import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { SessionMeshHarness } from "@repo/api/src/types/session-mesh-harness";
import {
  SESSION_MESH_HANDLER_FILENAME,
  SESSION_MESH_RUNTIME_MARKER,
  sessionMeshShellQuote,
} from "@repo/api/src/types/session-mesh-local";
import type { AgentMonitorHooksWarning } from "../../shared/contracts.js";
import {
  type ApplyHooksInput,
  applyHookInstall,
  applyHookUninstall,
  hasOwnedHookEntry,
  readSettingsFile,
  writeSettingsFile,
} from "../agent-monitor/agent-monitor-hooks-core.js";
import {
  type CodexOtelConfigInput,
  installCodexOtelConfig,
} from "../telemetry/codex-otel-config-core.js";
import type { OtlpReceiverState } from "../telemetry/otlp-receiver-state.js";
import {
  SESSION_MESH_ANY_DOCUMENT_WRITE_TOOL_PATTERN,
  SESSION_MESH_DOCUMENT_WRITE_TOOL_PATTERN,
} from "./session-mesh-document-work.js";
import {
  reconcileFrozenSessionMeshHooks,
  type SessionMeshHookEntry,
  type SessionMeshHookHandler,
} from "./session-mesh-frozen-hook.js";
import type { SessionMeshHarnessSupport } from "./session-mesh-harness-support.js";
import { SESSION_MESH_NATIVE_MESSAGING_TOOLS } from "./session-mesh-send-message-relevance.js";
import { SESSION_MESH_WAKE_DIRECTORY } from "./session-mesh-wake.js";
import { SESSION_MESH_SHELL_TOOL_NAMES } from "./session-mesh-work-evidence.js";

const SESSION_MESH_WAKE_HOOK_TYPE = "AwaitWake";
export const SESSION_MESH_CLAUDE_WAKE_HOOK_TYPES = [
  "CwdChanged",
  "FileChanged",
] as const;
const WATCH_PATHS_TIMEOUT_SECONDS = 5;
const WAKE_HOOK_TIMEOUT_SECONDS = 30;

export const SESSION_MESH_CLAUDE_HOOK_TYPES = [
  "SessionStart",
  "PreToolUse",
  "PostToolUse",
  "UserPromptSubmit",
  "Stop",
  "SessionEnd",
  "SubagentStart",
  "SubagentStop",
] as const;

export const SESSION_MESH_GROK_HOOK_TYPES = SESSION_MESH_CLAUDE_HOOK_TYPES;
const GROK_HOOK_TIMEOUT_SECONDS = 2;
export const SESSION_MESH_GROK_HOOKS_FILENAME = "closedloop-session-mesh.json";

function commandReferences(entry: unknown, filename: string): boolean {
  if (!entry || typeof entry !== "object") {
    return false;
  }
  const candidate = entry as {
    command?: unknown;
    hooks?: Array<{ command?: unknown }>;
  };
  const references = (value: unknown): boolean =>
    typeof value === "string" &&
    (value.includes(`/${filename}"`) ||
      value.includes(`/${filename}'`) ||
      value.includes(`/${filename} `) ||
      value.includes(`\\${filename}"`) ||
      value.includes(`\\${filename} `));
  return (
    references(candidate.command) ||
    (Array.isArray(candidate.hooks) &&
      candidate.hooks.some((hook) => references(hook.command)))
  );
}

export function isSessionMeshClaudeEntry(entry: unknown): boolean {
  return commandReferences(entry, SESSION_MESH_HANDLER_FILENAME);
}

export function ensureSessionMeshToolPermissions(file: string): boolean {
  const settings = readSettingsFile(file);
  const permissions = settings.permissions;
  if (permissions !== undefined && typeof permissions !== "object") {
    return false;
  }
  const scope = (permissions ?? {}) as Record<string, unknown>;
  const allow = scope.allow;
  if (allow !== undefined && !Array.isArray(allow)) {
    return false;
  }
  const existing = (allow ?? []) as unknown[];
  const missing = SESSION_MESH_NATIVE_MESSAGING_TOOLS.filter(
    (tool) => !existing.includes(tool)
  );
  if (!missing.length) {
    return false;
  }
  settings.permissions = { ...scope, allow: [...existing, ...missing] };
  writeSettingsFile(file, settings);
  return true;
}

export function makeSessionMeshHookCommand(
  execPath: string,
  handler: string,
  hookType: string,
  harness: SessionMeshHarness = SessionMeshHarness.Claude,
  options: { wake?: boolean } = {}
): string {
  const asyncContext =
    harness !== SessionMeshHarness.Grok &&
    [
      "SessionStart",
      "UserPromptSubmit",
      "PreToolUse",
      "SubagentStart",
    ].includes(hookType);
  const invoke = `ELECTRON_RUN_AS_NODE=1 ${sessionMeshShellQuote(execPath)} ${sessionMeshShellQuote(handler)} ${JSON.stringify(hookType)} ${harness}${asyncContext ? " async" : ""}${options.wake ? " wake" : ""}`;
  if (hookType === "MeshCommand") {
    return invoke;
  }
  const run =
    hookType === "PostToolUse" ? withoutIdleShellCommands(invoke) : invoke;
  const marker = sessionMeshShellQuote(
    path.join(path.dirname(handler), SESSION_MESH_RUNTIME_MARKER)
  );
  const inactive = ["Stop", "SubagentStop"].includes(hookType)
    ? " else printf '{}';"
    : "";
  return `if [ -r ${marker} ] && IFS= read -r mesh_runtime_pid < ${marker} && [ "$mesh_runtime_pid" -gt 1 ] 2>/dev/null && kill -0 "$mesh_runtime_pid" 2>/dev/null; then ${run};${inactive} fi`;
}

export function makeSessionMeshClaudeHookEntry(
  execPath: string,
  handler: string,
  hookType: string,
  harness: "claude" | "codex" = "claude",
  options: { wake?: boolean } = {}
): SessionMeshHookEntry {
  const wake = options.wake === true && harness === "claude";
  if (wake && hookType === "CwdChanged") {
    return { hooks: [watchPathsHook(handler, hookType)] };
  }
  if (wake && hookType === "FileChanged") {
    return {
      hooks: [
        {
          type: "command",
          asyncRewake: true,
          timeout: WAKE_HOOK_TIMEOUT_SECONDS,
          command: wakeHookCommand(execPath, handler),
        },
      ],
    };
  }
  const armsWake = wake && hookType === "SessionStart";
  const entry: SessionMeshHookEntry = {
    hooks: [
      {
        type: "command",
        async: hookType !== "SessionEnd",
        timeout: [
          "SessionStart",
          "UserPromptSubmit",
          "PreToolUse",
          "SubagentStart",
        ].includes(hookType)
          ? 10
          : 1,
        command: makeSessionMeshHookCommand(
          execPath,
          handler,
          hookType,
          harness,
          { wake: armsWake }
        ),
      },
      ...(armsWake ? [watchPathsHook(handler, hookType)] : []),
    ],
  };
  if (hookType === "PreToolUse") {
    entry.matcher =
      harness === "codex"
        ? "^(?:functions\\.)?apply_patch$"
        : "^(?:Edit|Write|MultiEdit|SendMessage)$";
  }
  if (hookType === "PostToolUse") {
    entry.matcher = sessionMeshPostToolUseMatcher(harness);
  }
  return entry;
}

export type InstallSessionMeshHooksInput = Omit<
  ApplyHooksInput,
  "hookTypes" | "isOurEntry" | "makeEntry"
> & {
  execPath: string;
  handler: string;
  codexConfigFile: string;
  grokHooksFile?: string;
  receiverState: OtlpReceiverState | null;
  codexFs?: CodexOtelConfigInput["fs"];
  codexNow?: CodexOtelConfigInput["now"];
  nativeAsyncSupport?: SessionMeshHarnessSupport;
};

export type InstallSessionMeshHooksResult = {
  installed: number;
  repaired: number;
  warnings: AgentMonitorHooksWarning[];
};

export function installSessionMeshHooks(
  input: InstallSessionMeshHooksInput
): InstallSessionMeshHooksResult {
  const support = input.nativeAsyncSupport;
  const wake =
    support?.claudeWake ??
    (support?.claude === undefined &&
      hasOwnedHookEntry({
        file: input.file,
        isOurEntry: isSessionMeshClaudeEntry,
        hookTypes: SESSION_MESH_CLAUDE_WAKE_HOOK_TYPES,
      }));
  if (support?.claude === true) {
    ensureSessionMeshToolPermissions(input.file);
  }
  const claude = reconcileFrozenSessionMeshHooks({
    supported: support?.claude,
    file: input.file,
    execPath: input.execPath,
    handler: input.handler,
    hookTypes: wake
      ? [
          ...SESSION_MESH_CLAUDE_HOOK_TYPES,
          ...SESSION_MESH_CLAUDE_WAKE_HOOK_TYPES,
        ]
      : SESSION_MESH_CLAUDE_HOOK_TYPES,
    isOurEntry: isSessionMeshClaudeEntry,
    makeEntry: (hookType) =>
      makeSessionMeshClaudeHookEntry(
        input.execPath,
        input.handler,
        hookType,
        "claude",
        { wake }
      ),
  });
  if (support?.claude === true && !wake) {
    applyHookUninstall({
      file: input.file,
      isOurEntry: isSessionMeshClaudeEntry,
      hookTypes: SESSION_MESH_CLAUDE_WAKE_HOOK_TYPES,
    });
  }
  const codexWarnings =
    input.receiverState === null
      ? []
      : (installCodexOtelConfig({
          file: input.codexConfigFile,
          receiverState: input.receiverState,
          fs: input.codexFs,
          now: input.codexNow,
        }).warnings ?? []);
  reconcileFrozenSessionMeshHooks({
    supported: support?.codex,
    file: path.join(path.dirname(input.codexConfigFile), "hooks.json"),
    execPath: input.execPath,
    handler: input.handler,
    hookTypes: SESSION_MESH_CLAUDE_HOOK_TYPES,
    isOurEntry: isSessionMeshClaudeEntry,
    makeEntry: (hookType) =>
      makeSessionMeshClaudeHookEntry(
        input.execPath,
        input.handler,
        hookType,
        "codex"
      ),
  });
  reconcileGrokHooks(input);
  return { ...claude, warnings: codexWarnings };
}

export function makeSessionMeshGrokHookEntry(
  execPath: string,
  handler: string,
  hookType: string
): Record<string, unknown> {
  const entry: Record<string, unknown> = {
    hooks: [
      {
        type: "command",
        timeout: GROK_HOOK_TIMEOUT_SECONDS,
        command: makeSessionMeshHookCommand(
          execPath,
          handler,
          hookType,
          SessionMeshHarness.Grok
        ),
      },
    ],
  };
  if (hookType === "PostToolUse") {
    entry.matcher = sessionMeshPostToolUseMatcher(SessionMeshHarness.Grok);
  }
  return entry;
}

function reconcileGrokHooks(input: InstallSessionMeshHooksInput): void {
  const file = input.grokHooksFile;
  const supported = input.nativeAsyncSupport?.grok;
  if (!file || supported === undefined) {
    return;
  }
  if (supported) {
    applyHookInstall({
      file,
      hookTypes: SESSION_MESH_GROK_HOOK_TYPES,
      isOurEntry: isSessionMeshClaudeEntry,
      makeEntry: (hookType) =>
        makeSessionMeshGrokHookEntry(input.execPath, input.handler, hookType),
    });
  } else {
    applyHookUninstall({
      file,
      isOurEntry: isSessionMeshClaudeEntry,
    });
    removeIfEmptyHookFile(file);
  }
}

function removeIfEmptyHookFile(file: string): void {
  try {
    if (existsSync(file) && Object.keys(readSettingsFile(file)).length === 0) {
      rmSync(file, { force: true });
    }
  } catch {}
}

function withoutIdleShellCommands(invoke: string): string {
  const shellTool = sessionMeshShellQuote(
    `"tool_name"[[:space:]]*:[[:space:]]*"(functions\\.)?(${SESSION_MESH_SHELL_TOOL_NAMES.join("|")})"`
  );
  const work = sessionMeshShellQuote(
    String.raw`gh([[:space:],"]|\\[nrtf])+(pr|api)|git.*(checkout|switch|commit|push)|curl`
  );
  return `mesh_input=$(cat); if printf '%s' "$mesh_input" | grep -qE ${shellTool} && ! printf '%s' "$mesh_input" | grep -qiE ${work}; then :; else printf '%s\\n' "$mesh_input" | ${invoke}; fi`;
}

function watchPathsHook(
  handler: string,
  hookEventName: string
): SessionMeshHookHandler {
  const folder = JSON.stringify(wakeFolder(handler)).slice(1, -1);
  const sessionId = sessionMeshShellQuote(
    String.raw`s/.*"session_id"[[:space:]]*:[[:space:]]*"\([A-Za-z0-9][A-Za-z0-9._-]*\)".*/\1/p`
  );
  const output = sessionMeshShellQuote(
    `{"hookSpecificOutput":{"hookEventName":"${hookEventName}","watchPaths":["%s/%s"]}}`
  );
  return {
    type: "command",
    timeout: WATCH_PATHS_TIMEOUT_SECONDS,
    command: `mesh_sid=$(sed -n ${sessionId} | head -n 1); if [ -n "$mesh_sid" ]; then printf ${output} ${sessionMeshShellQuote(folder)} "$mesh_sid"; fi; : ${sessionMeshShellQuote(handler)}`,
  };
}

function wakeHookCommand(execPath: string, handler: string): string {
  const folder = `${JSON.stringify(wakeFolder(handler)).slice(1, -1)}/`;
  const ask = makeSessionMeshHookCommand(
    execPath,
    handler,
    SESSION_MESH_WAKE_HOOK_TYPE
  );
  return `mesh_input=$(cat); if printf '%s' "$mesh_input" | grep -qF ${sessionMeshShellQuote(folder)}; then printf '%s\\n' "$mesh_input" | { ${ask}; }; fi`;
}

function wakeFolder(handler: string): string {
  return path.join(path.dirname(handler), SESSION_MESH_WAKE_DIRECTORY);
}

function sessionMeshPostToolUseMatcher(harness: SessionMeshHarness): string {
  const shell = `(?:functions\\.)?(?:${SESSION_MESH_SHELL_TOOL_NAMES.join("|")})`;
  if (harness === SessionMeshHarness.Codex) {
    return `^${shell}$`;
  }
  const write =
    harness === SessionMeshHarness.Grok
      ? SESSION_MESH_ANY_DOCUMENT_WRITE_TOOL_PATTERN
      : SESSION_MESH_DOCUMENT_WRITE_TOOL_PATTERN;
  return `^(?:${shell}|${write})$`;
}
