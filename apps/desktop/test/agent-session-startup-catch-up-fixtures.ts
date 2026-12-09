import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import type { DesktopAgentSessionsAck } from "../src/main/cloud/cloud-protocol.js";
import { effectiveDataRevision } from "../src/main/collectors/engine/effective-data-revision.js";
import { pumpSyncDrainTurn } from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

export const TARGET_A = "catch-up-target-a";
export const TARGET_B = "catch-up-target-b";
const MAX_PUMP_TURNS = 200;

export type SentSession = {
  externalSessionId: string;
  updatedAt?: string;
  dataRevision?: number | null;
};

type SendBatch = (batch: {
  sessions: SentSession[];
}) => Promise<DesktopAgentSessionsAck>;

const running: AgentSessionSyncService[] = [];
let lastProgress: (() => unknown) | undefined;

export function stopRunningServices(): void {
  for (const service of running.splice(0)) {
    service.stop();
  }
  lastProgress = undefined;
}

export function startService(
  source: FakeSyncSource,
  target: () => string,
  sendBatch: SendBatch
): AgentSessionSyncService {
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: target,
    sendBatch,
  });
  running.push(service);
  lastProgress = () => service.getSyncProgress();
  service.start();
  return service;
}

export function holdSends(): {
  send: () => Promise<DesktopAgentSessionsAck>;
  release: () => void;
  waitingCount: () => number;
} {
  let released = false;
  const waiting: (() => void)[] = [];
  return {
    send: () =>
      new Promise<DesktopAgentSessionsAck>((resolve) => {
        const ack = () => resolve({ accepted: true });
        if (released) {
          ack();
          return;
        }
        waiting.push(ack);
      }),
    release: () => {
      released = true;
      for (const ack of waiting.splice(0)) {
        ack();
      }
    },
    waitingCount: () => waiting.length,
  };
}

export function recordSends(sent: SentSession[]): SendBatch {
  return (batch) => {
    sent.push(...batch.sessions);
    return Promise.resolve({ accepted: true });
  };
}

export function sentIds(sent: readonly SentSession[]): string[] {
  return sent.map((session) => session.externalSessionId);
}

export function withRevision(
  session: SyncedAgentSession,
  dataRevision: number
): SyncedAgentSession {
  return { ...session, dataRevision };
}

export function sealSession(
  source: FakeSyncSource,
  id: string,
  updatedAt: string
): void {
  source.upsert(
    withRevision(makeSyncedSession(id, updatedAt), effectiveDataRevision())
  );
}

export function everyRevisionSealed(sent: readonly SentSession[]): boolean {
  return sent.every(
    (session) =>
      session.dataRevision === undefined ||
      session.dataRevision === null ||
      session.dataRevision >= 1
  );
}

export async function pumpUntil(
  predicate: () => boolean,
  label: string
): Promise<void> {
  for (let turn = 0; turn < MAX_PUMP_TURNS; turn += 1) {
    if (predicate()) {
      return;
    }
    await pumpSyncDrainTurn();
  }
  throw new Error(
    `never observed within ${MAX_PUMP_TURNS} turns: ${label} ${JSON.stringify(lastProgress?.())}`
  );
}

export class PassCountingSource extends FakeSyncSource {
  incrementalReads = 0;

  override listUpdatedSessionCursorRows(
    sinceUpdatedAt: string,
    observedTopIds: readonly string[]
  ) {
    this.incrementalReads += 1;
    return super.listUpdatedSessionCursorRows(sinceUpdatedAt, observedTopIds);
  }
}
