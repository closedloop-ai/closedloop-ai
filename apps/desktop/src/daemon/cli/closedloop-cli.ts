import fs from "node:fs";
import os from "node:os";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { readInstanceLockHolder } from "../../main/lifecycle/cross-process-instance-lock.js";
import { openDaemonAuthContext } from "../daemon-auth-context.js";
import { runDaemon } from "../daemon-main.js";
import { resolveDaemonHome } from "../daemon-paths.js";
import {
  currentUid,
  HOMEBREW_PREFIX_ENV,
  resolveServiceManager,
} from "../service/resolve-service-manager.js";
import { runServiceCommand } from "../service/service-command.js";
import { createServiceControl } from "../service/service-control.js";
import type { CliContext, CliPrompt } from "./cli-context.js";
import { runCli } from "./cli-run.js";
import {
  createDaemonSetupSteps,
  resolveSessionMeshHookPaths,
} from "./cli-session-mesh-step.js";
import { watchHomebrewInstall } from "./daemon-install-watch.js";

export function runClosedloopCli(argv: readonly string[]): Promise<number> {
  return runCli(argv, createProcessCliContext());
}

function createProcessCliContext(): CliContext {
  const { env, platform } = process;
  const homebrewPrefix = env[HOMEBREW_PREFIX_ENV];
  const readLockHolder = () => readInstanceLockHolder();
  const sessionMeshHooks = resolveSessionMeshHookPaths({
    cliPath: resolveCliPath(),
    execPath: process.execPath,
    homebrewPrefix,
  });
  const watchForRestart = homebrewPrefix
    ? watchHomebrewInstall({ homebrewPrefix, nodePath: process.execPath })
    : undefined;
  const resolveService: CliContext["resolveService"] = (dataDir) =>
    resolveServiceManager({
      platform,
      env,
      homeDir: os.homedir(),
      dataDir,
      uid: currentUid(),
      nodePath: process.execPath,
      cliPath: resolveCliPath(),
      run: runServiceCommand,
    });
  return {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
    resolveDataDir: () => resolveDaemonHome(),
    openAuthContext: (dataDir) => openDaemonAuthContext({ dataDir }),
    resolveService,
    createControl: (dataDir) =>
      createServiceControl({
        dataDir,
        platform,
        service: resolveService(dataDir),
        readLockHolder,
      }),
    readLockHolder,
    prompt: process.stdin.isTTY ? terminalPrompt : null,
    runDaemon: () =>
      runDaemon(undefined, { sessionMeshHooks }, watchForRestart),
    setupSteps: createDaemonSetupSteps({
      hooks: sessionMeshHooks,
      readLockHolder,
    }),
  };
}

function resolveCliPath(): string {
  const entry = process.argv[1];
  return entry === undefined
    ? fileURLToPath(import.meta.url)
    : fs.realpathSync(entry);
}

const terminalPrompt: CliPrompt = async (question) => {
  const terminal = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  const closed = new Promise<null>((resolve) => {
    terminal.once("close", () => resolve(null));
  });
  try {
    return await Promise.race([terminal.question(question), closed]);
  } finally {
    terminal.close();
  }
};
