import os from "node:os";
import path from "node:path";
import { DAEMON_HOME_ENV } from "@repo/api/src/types/session-mesh-local";
import { resolveDaemonLogPath } from "../daemon-log-file.js";
import { createHomebrewServiceManager } from "./homebrew-service.js";
import { createLaunchdServiceManager } from "./launchd-service.js";
import type { ServiceCommandRunner } from "./service-command.js";
import type { ServiceManager, ServiceProgram } from "./service-manager.js";
import { createSystemdServiceManager } from "./systemd-service.js";

export const HOMEBREW_PREFIX_ENV = "CLOSEDLOOP_HOMEBREW_PREFIX";

const SERVICE_LOG_FILE_NAME = "service.log";

export type ResolveServiceManagerInput = {
  platform: NodeJS.Platform;
  env: Readonly<Record<string, string | undefined>>;
  homeDir: string;
  dataDir: string;
  uid: number;
  nodePath: string;
  cliPath: string;
  run: ServiceCommandRunner;
};

export function resolveServiceManager(
  input: ResolveServiceManagerInput
): ServiceManager | null {
  const { env, run } = input;
  const dataDirOverride = env[DAEMON_HOME_ENV] || undefined;
  const homebrewPrefix = env[HOMEBREW_PREFIX_ENV];
  if (homebrewPrefix && dataDirOverride === undefined) {
    return createHomebrewServiceManager({ homebrewPrefix, run });
  }
  const program: ServiceProgram = {
    nodePath: input.nodePath,
    cliPath: input.cliPath,
    dataDirOverride,
  };
  if (input.platform === "darwin") {
    return createLaunchdServiceManager({
      homeDir: input.homeDir,
      uid: input.uid,
      logPath: path.join(
        path.dirname(resolveDaemonLogPath(input.dataDir)),
        SERVICE_LOG_FILE_NAME
      ),
      program,
      run,
    });
  }
  if (input.platform === "linux") {
    const xdgConfig = env.XDG_CONFIG_HOME;
    return createSystemdServiceManager({
      configHome:
        xdgConfig && path.isAbsolute(xdgConfig)
          ? xdgConfig
          : path.join(input.homeDir, ".config"),
      program,
      run,
    });
  }
  return null;
}

export function currentUid(): number {
  return process.getuid?.() ?? os.userInfo().uid;
}
