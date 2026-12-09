import { DesktopRendererEventChannel } from "../../shared/desktop-renderer-event-channel.js";
import { dataRevisionFor } from "../collectors/engine/data-revision.js";
import { buildZombieDbHolderOsDeps } from "../database/database-integrity/zombie-db-holder-os.js";
import {
  makeOwnProcessMatcher,
  reapZombieDatabaseHolders,
} from "../database/database-integrity/zombie-db-holder-reaper.js";
import { createDbHostAgentDatabase } from "../database/db-host/db-host-agent-database.js";
import {
  DbHostClient,
  type DbHostForkFn,
} from "../database/db-host/db-host-client.js";
import { createDbHostIdentityPublisher } from "../database/db-host/db-host-identity-publisher.js";
import {
  DB_HOST_RESTART_EXHAUSTED_RUNTIME_STATUS,
  DB_HOST_RESTART_EXHAUSTED_USER_REASON,
} from "../database/db-host/db-host-restart-budget.js";
import { DB_HOST_STORE_OP_PREFIX } from "../database/db-host/db-host-store-op-registry.js";
import type { DbHostAgentDatabase } from "../database/sqlite.js";
import { sendToRendererWindow } from "../ipc/renderer-ipc.js";
import { onFatalExit } from "../lifecycle/fatal-exit-notice.js";
import type { PackScanCoordinator } from "../packs/pack-scan-coordinator.js";
import { effectiveParsePolicy } from "../parse-policy/effective-parse-policy.js";
import {
  PARSE_POLICY_SET_STORE_OP,
  type ParsePolicy,
} from "../parse-policy/parse-policy.js";
import {
  createParsePolicyPusher,
  subscribeParsePolicyFlips,
} from "../parse-policy/parse-policy-resolver.js";
import {
  reportDbHostExitedUnexpectedly,
  reportDbHostRestartExhausted,
} from "../telemetry/db-host-exit-telemetry.js";
import type {
  AgentCaptureCoreOptions,
  InvokeStoreOp,
} from "./agent-dashboard-runtime-options.js";
import { resolveAgentDashboardDatabasePath } from "./agent-dashboard-runtime-paths.js";
import { routeStoreOp } from "./store-op-router.js";

type AgentDashboardDbHostLifecycleDeps = {
  options: AgentCaptureCoreOptions;
  log: (scope: string, message: string) => void;
  getPackScanCoordinator: () => PackScanCoordinator | null;
  fork?: DbHostForkFn;
};

export type AgentDashboardDbHostLifecycle = {
  agentDatabase: DbHostAgentDatabase;
  ready: Promise<DbHostAgentDatabase>;
  rawStoreOp: InvokeStoreOp;
  invokeStoreOp: InvokeStoreOp;
  beginClosing: () => void;
  close: () => Promise<void>;
  cancelRead: (token: string) => void;
  isUnderMemoryPressure: () => boolean;
};

async function reapZombieDbHoldersBeforeOpen(
  dbPath: string,
  log: (namespace: string, message: string) => void
): Promise<void> {
  const osDeps = buildZombieDbHolderOsDeps(process.platform, (message) =>
    log("agent-sqlite", message)
  );
  if (!osDeps) {
    return;
  }
  try {
    const result = await reapZombieDatabaseHolders(dbPath, {
      ...osDeps,
      isOwnProcessCommand: makeOwnProcessMatcher(dbPath),
    });
    if (result.reaped.length > 0) {
      log(
        "agent-sqlite",
        `zombie-db-reaper: released SQLite lock by reaping ${result.reaped.length} stale holder(s): ${result.reaped.join(
          ", "
        )}`
      );
    }
  } catch (error) {
    log(
      "agent-sqlite",
      `zombie-db-reaper: unexpected failure (continuing to open DB): ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
}

export function createAgentDashboardDbHostLifecycle(
  deps: AgentDashboardDbHostLifecycleDeps
): AgentDashboardDbHostLifecycle {
  const { options, log, getPackScanCoordinator, fork } = deps;
  const dbHost = new DbHostClient({
    fork,
    onEmit: (sessionId: string) => {
      sendToRendererWindow(
        options.getWindow(),
        DesktopRendererEventChannel.DbChanged,
        {
          sessionId,
        }
      );
    },
    onSessionTerminal: options.onSessionTerminal,
    onLog: (message: string) => log("agent-sqlite", message),
    onUnexpectedExit: (event) => reportDbHostExitedUnexpectedly(event),
    onRestartExhausted: (event) => {
      reportDbHostRestartExhausted(event);
      options.setAgentMonitorRuntimeStatus(
        DB_HOST_RESTART_EXHAUSTED_RUNTIME_STATUS
      );
      options.onTerminalFailure(DB_HOST_RESTART_EXHAUSTED_USER_REASON);
    },
  });
  const releaseFatalExitHook = onFatalExit(() => dbHost.beginClosing());
  const agentDatabase = createDbHostAgentDatabase(dbHost);
  const dbPath = resolveAgentDashboardDatabasePath(options.userDataPath);
  const identityPublisher = createDbHostIdentityPublisher({
    getIdentity: () => options.getUserIdentity?.() ?? null,
    setIdentity: (identity) => dbHost.setUserIdentity(identity),
  });
  const unsubscribeIdentity = options.subscribeUserIdentityChanged?.(() =>
    identityPublisher.sync()
  );
  const pushConfirmed = createParsePolicyPusher({
    push: (policy) => pushParsePolicy(policy),
    expectedRevision: dataRevisionFor,
    log: (message) => log("agent-sqlite", message),
  });
  const unsubscribeParsePolicy = subscribeParsePolicyFlips((policy) => {
    pushConfirmed(policy).catch(() => undefined);
  });
  const releaseIdentityWatch = (): void => {
    unsubscribeIdentity?.();
    identityPublisher.stop();
    unsubscribeParsePolicy();
  };
  const ready = reapZombieDbHoldersBeforeOpen(dbPath, log)
    .then(() => {
      const identity = options.getUserIdentity?.() ?? null;
      identityPublisher.seedFromChildOpen(identity);
      return dbHost.start({
        dataDir: dbPath,
        identity,
        parsePolicy: effectiveParsePolicy(),
      });
    })
    .then(
      () => {
        identityPublisher.sync();
        return agentDatabase;
      },
      (error: unknown) => {
        dbHost.beginClosing();
        releaseFatalExitHook();
        releaseIdentityWatch();
        throw error;
      }
    );

  const rawStoreOp = (name: string, args: unknown[] = []): Promise<unknown> =>
    dbHost.invoke(`${DB_HOST_STORE_OP_PREFIX}${name}`, args);
  function pushParsePolicy(policy: ParsePolicy): Promise<unknown> {
    dbHost.retainParsePolicy(policy);
    return rawStoreOp(PARSE_POLICY_SET_STORE_OP, [policy]);
  }
  const invokeStoreOp = (
    name: string,
    args: unknown[] = []
  ): Promise<unknown> =>
    routeStoreOp(name, args, {
      packScanCoordinator: getPackScanCoordinator(),
      rawStoreOp,
    });

  return {
    agentDatabase,
    ready,
    rawStoreOp,
    invokeStoreOp,
    beginClosing: () => {
      releaseFatalExitHook();
      releaseIdentityWatch();
      dbHost.beginClosing();
    },
    close: () => {
      releaseFatalExitHook();
      releaseIdentityWatch();
      return dbHost.close();
    },
    isUnderMemoryPressure: () => dbHost.isUnderMemoryPressure(),
    cancelRead: (token: string) => dbHost.cancelRead(token),
  };
}
