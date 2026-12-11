import { type DbHostResponse, DbHostResponseKind } from "./db-host-protocol.js";
import type { DbStoreClientDeps } from "./db-store-client.js";

export type DbHostStoreRelay = Pick<
  DbStoreClientDeps,
  | "onCommittedWrite"
  | "onDeath"
  | "onDurableLog"
  | "onEmit"
  | "onLog"
  | "onSessionTerminal"
  | "onTelemetry"
  | "onWriteTask"
>;

export type DbHostStoreRelayDeps = {
  post: (message: DbHostResponse) => void;
  onCommittedWrite: () => void;
  onWriteTask: DbHostStoreRelay["onWriteTask"];
  onDeath: (reason: string) => void;
};

export function createDbHostStoreRelay(
  deps: DbHostStoreRelayDeps
): DbHostStoreRelay {
  return {
    onEmit: (sessionId) =>
      deps.post({ kind: DbHostResponseKind.Emit, sessionId }),
    onSessionTerminal: (notice) =>
      deps.post({
        kind: DbHostResponseKind.SessionTerminal,
        sessionId: notice.sessionId,
        status: notice.status,
      }),
    onCommittedWrite: deps.onCommittedWrite,
    onWriteTask: deps.onWriteTask,
    onLog: (message) => deps.post({ kind: DbHostResponseKind.Log, message }),
    onDurableLog: (level, line) =>
      deps.post({ kind: DbHostResponseKind.DurableLog, level, line }),
    onTelemetry: (event) =>
      deps.post({ kind: DbHostResponseKind.Telemetry, event }),
    onDeath: deps.onDeath,
  };
}
