import { existsSync } from "node:fs";
import path from "node:path";
import {
  describeInstanceLockHolder,
  InstanceLockHolderKind,
  type InstanceLockRecord,
} from "../../main/lifecycle/cross-process-instance-lock.js";
import { gatewayLog } from "../../main/logging/gateway-logger.js";
import {
  reconcileSessionMeshHooks,
  SESSION_MESH_HOOKS_LOG_TAG,
  type SessionMeshHookReconcileInput,
} from "../../main/session-mesh/session-mesh-hook-reconcile.js";
import {
  DAEMON_SETUP_STEPS,
  type SetupStep,
  SetupStepOutcome,
} from "./cli-setup-steps.js";

export function createSessionMeshSetupStep(deps: {
  hooksDir: string;
  execPath: string;
  readLockHolder: () => InstanceLockRecord | null;
  detectHarnessSupport?: SessionMeshHookReconcileInput["detectHarnessSupport"];
}): SetupStep {
  return {
    name: "Session Mesh",
    run: async ({ dataDir, err }) => {
      const holder = deps.readLockHolder();
      if (holder?.kind === InstanceLockHolderKind.Desktop) {
        err(describeInstanceLockHolder(holder));
        return SetupStepOutcome.Failed;
      }
      try {
        await reconcileSessionMeshHooks({
          userDataPath: dataDir,
          hooksDir: deps.hooksDir,
          execPath: deps.execPath,
          receiverState: null,
          log: {
            info: () => undefined,
            warn: (message) =>
              gatewayLog.warn(SESSION_MESH_HOOKS_LOG_TAG, message),
          },
          detectHarnessSupport: deps.detectHarnessSupport,
        });
        return SetupStepOutcome.Done;
      } catch (error) {
        err(error instanceof Error ? error.message : String(error));
        return SetupStepOutcome.Failed;
      }
    },
  };
}

/**
 * `closedloop setup`'s steps for the running install: the Session Mesh step,
 * then the shared ones. Setup stops at the first failed step, so the MCP
 * registration, which can fail on a harness config the user owns, runs after
 * the daemon's own hooks are in.
 */
export function createDaemonSetupSteps(deps: {
  hooks: { hooksDir: string; execPath: string };
  readLockHolder: () => InstanceLockRecord | null;
  detectHarnessSupport?: SessionMeshHookReconcileInput["detectHarnessSupport"];
}): readonly SetupStep[] {
  return [
    createSessionMeshSetupStep({
      ...deps.hooks,
      readLockHolder: deps.readLockHolder,
      detectHarnessSupport: deps.detectHarnessSupport,
    }),
    ...DAEMON_SETUP_STEPS,
  ];
}

export function resolveSessionMeshHookPaths(input: {
  cliPath: string;
  execPath: string;
  homebrewPrefix: string | undefined;
}): { hooksDir: string; execPath: string } {
  return {
    hooksDir: resolveCliHooksDir(input.cliPath),
    execPath: resolveHookNodePath(input.execPath, input.homebrewPrefix),
  };
}

export function resolveCliHooksDir(cliPath: string): string {
  return path.join(path.dirname(cliPath), "..", "resources", "hooks");
}

function resolveHookNodePath(
  execPath: string,
  homebrewPrefix: string | undefined
): string {
  if (homebrewPrefix) {
    const stable = path.join(homebrewPrefix, "opt", "node", "bin", "node");
    if (existsSync(stable)) {
      return stable;
    }
  }
  return execPath;
}
