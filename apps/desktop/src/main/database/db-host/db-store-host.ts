import { resolveBinaryFromLoginShellSync } from "../../../server/shell-path.js";
import { detectBillingMode } from "../../cost/billing-mode-detector.js";
import { routeDurableLogsToSink } from "../../logging/durable-log-sink.js";
import { setEffectiveParsePolicy } from "../../parse-policy/effective-parse-policy.js";
import { readParsePolicy } from "../../parse-policy/parse-policy.js";
import { setTelemetryRelaySink } from "../../telemetry/telemetry-relay-sink.js";
import {
  openSqliteAgentDatabase,
  type SqliteAgentDatabase,
} from "../sqlite.js";
import { createDbHostDurableLogRelay } from "./db-host-durable-log.js";
import { callDbHostOp } from "./db-host-invoke-dispatch.js";
import { installProcessCrashLogging } from "./db-host-memory-watchdog.js";
import type {
  DbHostInitOptions,
  DbHostUserIdentity,
} from "./db-host-protocol.js";
import {
  DB_HOST_STORE_OP_PREFIX,
  type DbHostStoreOpRegistry,
  dispatchDbHostStoreOp,
} from "./db-host-store-op-registry.js";
import { createDbHostTelemetryRelaySink } from "./db-host-telemetry-relay.js";
import { createDbStoreOps } from "./db-store-ops.js";
import {
  type DbStoreResponse,
  DbStoreResponseKind,
} from "./db-store-protocol.js";
import { createSessionOwnerClaimTracker } from "./session-owner-claim-tracker.js";

const HEAP_PUBLISH_INTERVAL_MS = 1000;

export type DbStoreHostDeps = {
  post: (message: DbStoreResponse) => void;
};

export type DbStoreHost = {
  open: (options: DbHostInitOptions) => Promise<void>;
  execute: (op: string, args: unknown[]) => Promise<unknown>;
  setIdentity: (identity: DbHostUserIdentity) => void;
  close: () => Promise<void>;
  publishMemorySample: () => void;
};

export function createDbStoreHost(deps: DbStoreHostDeps): DbStoreHost {
  let agentDatabase: SqliteAgentDatabase | null = null;
  let currentIdentity: DbHostUserIdentity = null;
  let storeOps: DbHostStoreOpRegistry | null = null;
  let heapTimer: ReturnType<typeof setInterval> | null = null;

  const storeLog = (message: string): void => {
    deps.post({ kind: DbStoreResponseKind.Log, message });
  };

  routeDurableLogsToSink(
    createDbHostDurableLogRelay({
      post: (message) =>
        deps.post({
          kind: DbStoreResponseKind.DurableLog,
          level: message.level,
          line: message.line,
        }),
    })
  );
  setTelemetryRelaySink(
    createDbHostTelemetryRelaySink({
      post: (message) =>
        deps.post({
          kind: DbStoreResponseKind.Telemetry,
          event: message.event,
        }),
      log: storeLog,
    })
  );

  installProcessCrashLogging(storeLog);

  const cachedBinaryPaths = new Map<string, string>();

  const sessionOwnerClaimTracker = createSessionOwnerClaimTracker({
    claim: (identity) => agentDatabase?.claimSessionOwnerIdentity(identity),
    log: storeLog,
  });

  const publishMemorySample = (): void => {
    const { heapUsed, rss } = process.memoryUsage();
    deps.post({ kind: DbStoreResponseKind.Heap, heapUsed, rss });
  };

  const resolveCachedBinaryPath = (binary: "git"): string => {
    const cached = cachedBinaryPaths.get(binary);
    if (cached !== undefined) {
      return cached;
    }
    const resolved = resolveBinaryFromLoginShellSync(binary).path;
    cachedBinaryPaths.set(binary, resolved);
    return resolved;
  };

  const open = async (options: DbHostInitOptions): Promise<void> => {
    currentIdentity = options.identity ?? null;
    setEffectiveParsePolicy(readParsePolicy(options.parsePolicy));
    agentDatabase = await openSqliteAgentDatabase({
      dataDir: options.dataDir,
      staleMinutes: options.staleMinutes,
      detectBillingMode,
      emit: (sessionId: string) => {
        agentDatabase?.sessions
          .handleSessionMutation(sessionId)
          .catch(() => undefined);
        deps.post({ kind: DbStoreResponseKind.Emit, sessionId });
      },
      onCommittedWrite: () =>
        deps.post({ kind: DbStoreResponseKind.CommittedWrite }),
      onWriteTaskPhase: (token, phase, taskSeq) =>
        deps.post({
          kind: DbStoreResponseKind.WriteTask,
          token,
          phase,
          taskSeq,
        }),
      onSessionTerminal: (notice) =>
        deps.post({
          kind: DbStoreResponseKind.SessionTerminal,
          sessionId: notice.sessionId,
          status: notice.status,
        }),
      getUserIdentity: () => currentIdentity,
      resolveGitPath: () => resolveCachedBinaryPath("git"),
      log: storeLog,
    });
    storeOps = createDbStoreOps({ log: storeLog });
    heapTimer = setInterval(publishMemorySample, HEAP_PUBLISH_INTERVAL_MS);
    heapTimer.unref?.();
  };

  const execute = async (op: string, args: unknown[]): Promise<unknown> => {
    const db = agentDatabase;
    const ops = storeOps;
    if (!(db && ops)) {
      throw new Error("db-host not initialized");
    }
    if (op.startsWith(DB_HOST_STORE_OP_PREFIX)) {
      return await dispatchDbHostStoreOp(ops, db, op, args);
    }
    return await callDbHostOp(db, op, args);
  };

  const setIdentity = (identity: DbHostUserIdentity): void => {
    currentIdentity = identity;
    sessionOwnerClaimTracker.onIdentity(identity);
  };

  const close = async (): Promise<void> => {
    if (heapTimer) {
      clearInterval(heapTimer);
      heapTimer = null;
    }
    await agentDatabase?.close();
    agentDatabase = null;
    storeOps = null;
  };

  return {
    open,
    execute,
    setIdentity,
    close,
    publishMemorySample,
  };
}
