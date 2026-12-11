import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describeInstanceLockHolder } from "../main/lifecycle/cross-process-instance-lock.js";
import {
  type DaemonRootOptions,
  DaemonStartOutcome,
  startDaemonRoot,
} from "./daemon-root.js";
import { KeychainUnavailableError } from "./keychain/keychain-errors.js";

export const DaemonExitCode = {
  Stopped: 0,
  Failed: 1,
  AlreadyRunning: 3,
  RestartRequired: 75,
} as const;
export type DaemonExitCode =
  (typeof DaemonExitCode)[keyof typeof DaemonExitCode];

const SHUTDOWN_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

export type DaemonRestartWatch = (requestRestart: () => void) => () => void;

export async function runDaemon(
  print: (line: string) => void = (line) => {
    process.stderr.write(`${line}\n`);
  },
  rootOptions: DaemonRootOptions = {},
  watchForRestart?: DaemonRestartWatch
): Promise<DaemonExitCode> {
  const result = await startDaemonRoot(rootOptions);
  if (result.outcome === DaemonStartOutcome.Held) {
    print(describeInstanceLockHolder(result.holder));
    return DaemonExitCode.AlreadyRunning;
  }
  const { root } = result;
  const stop = () => {
    root.stop().catch(() => undefined);
  };
  for (const signal of SHUTDOWN_SIGNALS) {
    process.once(signal, stop);
  }
  let restartRequested = false;
  const stopWatching = watchForRestart?.(() => {
    restartRequested = true;
    stop();
  });
  await root.stopped;
  stopWatching?.();
  for (const signal of SHUTDOWN_SIGNALS) {
    process.off(signal, stop);
  }
  return restartRequested
    ? DaemonExitCode.RestartRequired
    : DaemonExitCode.Stopped;
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) {
    return false;
  }
  try {
    return realpathSync(entry) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  runDaemon(undefined, {
    sessionMeshHooks: {
      hooksDir: path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        "..",
        "..",
        "resources",
        "hooks"
      ),
      execPath: process.execPath,
    },
  })
    .then((code) => process.exit(code))
    .catch((error: unknown) => {
      process.stderr.write(
        `${error instanceof KeychainUnavailableError ? error.message : String(error)}\n`
      );
      process.exit(DaemonExitCode.Failed);
    });
}
