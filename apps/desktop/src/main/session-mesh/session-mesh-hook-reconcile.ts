import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { SessionMeshHarness } from "@repo/api/src/types/session-mesh-harness";
import {
  SESSION_MESH_CAPABILITIES_FILENAME,
  SESSION_MESH_CAPABILITIES_SCHEMA_VERSION,
  SESSION_MESH_COMMAND_OPERATIONS,
  SESSION_MESH_DIRECTORY_NAME,
  SESSION_MESH_HANDLER_FILENAME,
  SESSION_MESH_TOOL_FILENAME,
  SessionMeshCommandPrincipal,
  sessionMeshCapabilitiesValidator,
} from "@repo/api/src/types/session-mesh-local";
import { BUILD_APP_VERSION } from "../../shared/build-info.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import { watchGrokSessionCollectionFlag } from "../settings/grok-collection-flag.js";
import type { OtlpReceiverState } from "../telemetry/otlp-receiver-state.js";
import { getCodexConfigPath } from "../util/codex-home-paths.js";
import { getGrokHome } from "../util/grok-home-paths.js";
import {
  installSessionMeshCommandPack,
  removeSessionMeshCommandPack,
} from "./session-mesh-command-pack.js";
import { detectSessionMeshHarnessSupport } from "./session-mesh-harness-support.js";
import {
  type InstallSessionMeshHooksResult,
  installSessionMeshHooks,
  SESSION_MESH_GROK_HOOKS_FILENAME,
} from "./session-mesh-hook-installer-core.js";
import { sessionMeshLocalToken } from "./session-mesh-local-auth.js";

export type SessionMeshHookReconcileInput = {
  userDataPath: string;
  hooksDir: string;
  execPath: string;
  receiverState: OtlpReceiverState | null;
  log: {
    info: (message: string) => void;
    warn: (message: string) => void;
  };
  detectHarnessSupport?: typeof detectSessionMeshHarnessSupport;
};

export async function reconcileSessionMeshHooks(
  input: SessionMeshHookReconcileInput
): Promise<InstallSessionMeshHooksResult> {
  const nativeAsyncSupport = await (
    input.detectHarnessSupport ?? detectSessionMeshHarnessSupport
  )();
  sessionMeshLocalToken(input.userDataPath);
  const handler = refreshHandlerCopy(input.hooksDir, input.userDataPath);
  const tool = refreshToolCopy(input.hooksDir, path.dirname(handler));
  writeCapabilities(path.dirname(handler));
  const harnesses = [
    SessionMeshHarness.Claude,
    SessionMeshHarness.Codex,
    SessionMeshHarness.Grok,
  ] as const;
  for (const harness of harnesses) {
    const skillsDirectory = path.join(harnessHome(harness), "skills");
    try {
      if (harness === SessionMeshHarness.Grok && !nativeAsyncSupport.grok) {
        if (nativeAsyncSupport.grok === false) {
          removeSessionMeshCommandPack(skillsDirectory);
        }
        continue;
      }
      installSessionMeshCommandPack({
        harness,
        handler,
        ...(tool ? { tool } : {}),
        execPath: input.execPath,
        skillsDirectory,
      });
    } catch (error) {
      input.log.warn(
        `Command pack unavailable for ${harness}: ${String(error)}`
      );
    }
  }
  const result = installSessionMeshHooks({
    file: claudeSettingsPath(),
    execPath: input.execPath,
    handler,
    codexConfigFile: getCodexConfigPath(),
    grokHooksFile: path.join(
      getGrokHome(),
      "hooks",
      SESSION_MESH_GROK_HOOKS_FILENAME
    ),
    receiverState: input.receiverState,
    nativeAsyncSupport,
  });
  if (!(nativeAsyncSupport.claude && nativeAsyncSupport.codex)) {
    input.log.warn(
      "Native Mesh hooks skipped for an unavailable or unverified harness version; normal agent execution is unaffected"
    );
  }
  input.log.info(
    `reconciled ${result.installed} Claude hook entr${result.installed === 1 ? "y" : "ies"} (${result.repaired} repaired)`
  );
  for (const warning of result.warnings) {
    input.log.warn(`${warning.code} for ${warning.path}: ${warning.message}`);
  }
  return result;
}

export function reconcileSessionMeshHooksOnBoot(
  input: Omit<SessionMeshHookReconcileInput, "log">
): Promise<void> {
  latestBootInput = input;
  if (!watchingGrokFlag) {
    watchingGrokFlag = true;
    watchGrokSessionCollectionFlag(() => {
      if (latestBootInput) {
        reconcileSessionMeshHooksOnBoot(latestBootInput).catch(() => undefined);
      }
    });
  }
  const run = bootReconcileQueue.then(() => reconcileOnBoot(input));
  bootReconcileQueue = run;
  return run;
}

async function reconcileOnBoot(
  input: Omit<SessionMeshHookReconcileInput, "log">
): Promise<void> {
  try {
    await reconcileSessionMeshHooks({
      ...input,
      log: {
        info: (message) => gatewayLog.info(SESSION_MESH_HOOKS_LOG_TAG, message),
        warn: (message) => gatewayLog.warn(SESSION_MESH_HOOKS_LOG_TAG, message),
      },
    });
  } catch (error) {
    gatewayLog.warn(
      SESSION_MESH_HOOKS_LOG_TAG,
      `Session Mesh hook reconciliation failed: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

export const SESSION_MESH_HOOKS_LOG_TAG = "session-mesh-hooks";

let watchingGrokFlag = false;
let latestBootInput: Omit<SessionMeshHookReconcileInput, "log"> | null = null;
let bootReconcileQueue: Promise<void> = Promise.resolve();

function harnessHome(harness: SessionMeshHarness): string {
  if (harness === SessionMeshHarness.Grok) {
    return getGrokHome();
  }
  return path.dirname(
    harness === SessionMeshHarness.Claude
      ? claudeSettingsPath()
      : getCodexConfigPath()
  );
}

function claudeSettingsPath(): string {
  const home =
    process.env.CLAUDE_CONFIG_DIR ||
    process.env.CLAUDE_HOME ||
    path.join(os.homedir(), ".claude");
  return path.join(home, "settings.json");
}

function refreshHandlerCopy(hooksDir: string, userDataPath: string): string {
  const source = path.join(hooksDir, SESSION_MESH_HANDLER_FILENAME);
  if (!existsSync(source)) {
    throw new Error(`${SESSION_MESH_HANDLER_FILENAME} not found at ${source}`);
  }
  const destination = path.join(
    userDataPath,
    SESSION_MESH_DIRECTORY_NAME,
    SESSION_MESH_HANDLER_FILENAME
  );
  mkdirSync(path.dirname(destination), { recursive: true });
  replaceIfChanged(source, destination);
  return destination;
}

function refreshToolCopy(hooksDir: string, meshDir: string): string | null {
  const source = path.join(hooksDir, SESSION_MESH_TOOL_FILENAME);
  if (!existsSync(source)) {
    return null;
  }
  const destination = path.join(meshDir, SESSION_MESH_TOOL_FILENAME);
  replaceIfChanged(source, destination);
  return destination;
}

function writeCapabilities(meshDir: string) {
  const capabilities = sessionMeshCapabilitiesValidator.parse({
    schemaVersion: SESSION_MESH_CAPABILITIES_SCHEMA_VERSION,
    appVersion: BUILD_APP_VERSION,
    operations: [...SESSION_MESH_COMMAND_OPERATIONS],
    principals: [SessionMeshCommandPrincipal.Person],
  });
  const file = path.join(meshDir, SESSION_MESH_CAPABILITIES_FILENAME);
  const content = `${JSON.stringify(capabilities)}\n`;
  if (existsSync(file) && readFileSync(file, "utf8") === content) {
    return;
  }
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, content, { mode: 0o600 });
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function replaceIfChanged(source: string, destination: string): void {
  const sourceContent = readFileSync(source);
  if (
    !(
      existsSync(destination) && readFileSync(destination).equals(sourceContent)
    )
  ) {
    const temporary = `${destination}.${process.pid}.tmp`;
    try {
      copyFileSync(source, temporary);
      renameSync(temporary, destination);
    } finally {
      rmSync(temporary, { force: true });
    }
  }
}
