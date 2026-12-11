import { rmSync } from "node:fs";
import path from "node:path";
import {
  SESSION_MESH_HANDLER_FILENAME,
  sessionMeshShellQuote,
} from "@repo/api/src/types/session-mesh-local";
import { writeFileIfChanged } from "../../daemon/service/service-file.js";
import {
  type ApplyHooksInput,
  applyHookInstall,
  applyHookUninstall,
  hasOwnedHookEntry,
} from "../agent-monitor/agent-monitor-hooks-core.js";

const SESSION_MESH_HOOK_SCRIPT_FILENAME = "closedloop-session-mesh-hook.sh";

export type SessionMeshHookHandler = {
  type: "command";
  command: string;
  async?: boolean;
  asyncRewake?: boolean;
  timeout?: number;
};

export type SessionMeshHookEntry = {
  hooks: SessionMeshHookHandler[];
  matcher?: string;
};

type InstallFrozenSessionMeshHooksInput = Pick<
  ApplyHooksInput,
  "file" | "hookTypes" | "isOurEntry"
> & {
  makeEntry: (hookType: string) => SessionMeshHookEntry;
  execPath: string;
  handler: string;
};

function sessionMeshHookScriptPath(settingsFile: string): string {
  return path.join(
    path.dirname(settingsFile),
    "hooks",
    SESSION_MESH_HOOK_SCRIPT_FILENAME
  );
}

export function reconcileFrozenSessionMeshHooks(
  input: InstallFrozenSessionMeshHooksInput & { supported?: boolean }
): { installed: number; repaired: number } {
  if (input.supported === true) {
    return installFrozenSessionMeshHooks(input);
  }
  if (input.supported === false) {
    applyHookUninstall({ file: input.file, isOurEntry: input.isOurEntry });
    rmSync(sessionMeshHookScriptPath(input.file), { force: true });
  } else if (
    hasOwnedHookEntry({ file: input.file, isOurEntry: input.isOurEntry })
  ) {
    writeSessionMeshHookScript(input);
  }
  return { installed: 0, repaired: 0 };
}

function installFrozenSessionMeshHooks(
  input: InstallFrozenSessionMeshHooksInput
): { installed: number; repaired: number } {
  const script = writeSessionMeshHookScript(input);
  return applyHookInstall({
    file: input.file,
    hookTypes: input.hookTypes,
    isOurEntry: input.isOurEntry,
    makeEntry: (hookType) =>
      frozenSessionMeshHookEntry(script, hookType, input.makeEntry(hookType)),
  });
}

function frozenSessionMeshHookEntry(
  script: string,
  hookType: string,
  entry: SessionMeshHookEntry
): SessionMeshHookEntry {
  return {
    ...entry,
    hooks: entry.hooks.map((hook, index) => ({
      ...hook,
      command: frozenSessionMeshHookCommand(
        script,
        scriptBranch(hookType, index)
      ),
    })),
  };
}

function frozenSessionMeshHookCommand(script: string, branch: string): string {
  const file = sessionMeshShellQuote(script);
  return `: ${sessionMeshShellQuote(`/${SESSION_MESH_HANDLER_FILENAME}`)}; [ -r ${file} ] || exit 0; exec /bin/sh ${file} ${sessionMeshShellQuote(branch)}`;
}

function scriptBranch(hookType: string, index: number): string {
  return index === 0 ? hookType : `${hookType}.${index}`;
}

function sessionMeshHookScript(
  execPath: string,
  handler: string,
  entries: [string, SessionMeshHookEntry][]
): string {
  const branches = entries.flatMap(([hookType, entry]) =>
    entry.hooks.map(
      (hook, index) =>
        `${sessionMeshShellQuote(scriptBranch(hookType, index))})\n  ${hook.command}\n  ;;`
    )
  );
  return [
    "#!/bin/sh",
    `[ -x ${sessionMeshShellQuote(execPath)} ] && [ -r ${sessionMeshShellQuote(handler)} ] || exit 0`,
    'case "$1" in',
    ...branches,
    "esac",
    "",
  ].join("\n");
}

function writeSessionMeshHookScript(
  input: InstallFrozenSessionMeshHooksInput
): string {
  const script = sessionMeshHookScriptPath(input.file);
  writeFileIfChanged(
    script,
    sessionMeshHookScript(
      input.execPath,
      input.handler,
      input.hookTypes.map((hookType) => [hookType, input.makeEntry(hookType)])
    )
  );
  return script;
}
