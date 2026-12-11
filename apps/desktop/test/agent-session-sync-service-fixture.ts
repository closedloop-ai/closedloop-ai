import type {
  AgentSessionSyncBatch,
  AgentSessionSyncTransportPayload,
} from "../src/main/agent-sync/agent-session-sync-contract.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import type { DesktopAgentSessionsAckReason } from "../src/main/cloud/cloud-protocol.js";
import { Observability } from "../src/main/telemetry/observability.js";
import type { TelemetryEventPayload } from "../src/main/telemetry/telemetry-protocol.js";
import type { FakeSyncSource } from "./fake-sync-source.js";

export async function flush(): Promise<void> {
  await Promise.resolve();
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

export async function settle(service: AgentSessionSyncService): Promise<void> {
  await service.whenSessionSyncSettled();
  await flush();
  await service.whenSessionSyncSettled();
}

export function makeAcceptingService(
  source: FakeSyncSource,
  sent: AgentSessionSyncBatch[],
  computeTargetId: string
): AgentSessionSyncService {
  const sendBatch = (
    batch: AgentSessionSyncTransportPayload
  ): Promise<
    | { accepted: true }
    | { accepted: false; reason: DesktopAgentSessionsAckReason }
  > => {
    sent.push(batch);
    return Promise.resolve({ accepted: true });
  };
  return new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => computeTargetId,
    sendBatch,
  });
}

export function sentIds(sent: AgentSessionSyncBatch[]): string[] {
  return sent.flatMap((batch) =>
    batch.sessions.map((session) => session.externalSessionId)
  );
}

export function armTelemetry(): {
  events: TelemetryEventPayload[];
  restore: () => void;
} {
  const events: TelemetryEventPayload[] = [];
  const original = Observability.getTelemetryEmitter;
  Observability.getTelemetryEmitter = () => ({
    emit: (event: TelemetryEventPayload) => {
      events.push(event);
    },
  });
  return {
    events,
    restore: () => {
      Observability.getTelemetryEmitter = original;
    },
  };
}
