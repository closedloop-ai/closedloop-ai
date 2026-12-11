import { MAX_SYNCED_ACTIVITY_SEGMENTS } from "@repo/api/src/types/agent-session";
import {
  MAX_CONSECUTIVE_TRANSPORT_ERRORS,
  MAX_CONSECUTIVE_TRANSPORT_TIMEOUTS,
  MAX_CONSECUTIVE_VALIDATION_FAILED,
} from "../src/main/agent-sync/agent-session-sync-backoff-policy.js";
import type {
  AgentSessionSyncTransportPayload,
  SyncedAgentSession,
} from "../src/main/agent-sync/agent-session-sync-contract.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import type { AgentSessionSyncServiceOptions } from "../src/main/agent-sync/agent-session-sync-service-options.js";
import type { AgentSessionSyncSource } from "../src/main/agent-sync/agent-session-sync-source.js";
import type { DesktopAgentSessionsAck } from "../src/main/cloud/cloud-protocol.js";
import type { DesktopSyncBatchEventInput } from "../src/main/telemetry/app-otel-runtime.js";
import { LANE_STALL_MAX_RETRY_MS } from "../src/shared/lane-stall-clock.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

export async function runWithMockedNow(
  body: (clock: { advance: (ms: number) => void }) => Promise<void>,
  startMs?: number
): Promise<void> {
  const realNow = Date.now;
  let virtualNow = startMs ?? realNow();
  Date.now = () => virtualNow;
  try {
    await body({
      advance: (ms) => {
        virtualNow += ms;
      },
    });
  } finally {
    Date.now = realNow;
  }
}

export class ResettingSyncSource extends FakeSyncSource {
  onLoad: () => void = () => undefined;

  override loadSyncedSessions(ids: string[]) {
    this.onLoad();
    return super.loadSyncedSessions(ids);
  }
}

export class UnhydratableFlaggingSyncSource extends FakeSyncSource {
  findLocallyUnhydratableCallCount = 0;

  findLocallyUnhydratableSessions(ids: string[], _maxBytes: number) {
    this.findLocallyUnhydratableCallCount += 1;
    return ids.map((id) => ({ id, payloadBytes: Number.MAX_SAFE_INTEGER }));
  }
}

export function makeService(
  source: AgentSessionSyncSource,
  sendBatch: (
    batch: AgentSessionSyncTransportPayload
  ) => Promise<DesktopAgentSessionsAck>
) {
  return new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    sendBatch,
  });
}

export function makeServiceCapturingSyncTelemetry(
  source: AgentSessionSyncSource,
  sendBatch: AgentSessionSyncServiceOptions["sendBatch"],
  capture: {
    sync: DesktopSyncBatchEventInput[];
    batchOutcome?: AgentSessionSyncServiceOptions["onBatchOutcome"];
  }
) {
  return new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    sendBatch,
    onSyncBatchTelemetry: (event) => {
      capture.sync.push(event);
    },
    onBatchOutcome: capture.batchOutcome,
  });
}

export function makeServiceWithIdentity(
  source: AgentSessionSyncSource,
  sendBatch: (
    batch: AgentSessionSyncTransportPayload
  ) => Promise<DesktopAgentSessionsAck>,
  computeTargetId: string,
  capture?: { sync: DesktopSyncBatchEventInput[] },
  identity?: { organizationId: string; userId: string }
) {
  return new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => computeTargetId,
    ...(identity ? { getSyncIdentity: () => identity } : {}),
    sendBatch,
    ...(capture
      ? {
          onSyncBatchTelemetry: (event: DesktopSyncBatchEventInput) => {
            capture.sync.push(event);
          },
        }
      : {}),
  });
}

export function makeIdleSession(
  id: string,
  updatedAt: string
): SyncedAgentSession {
  return {
    externalSessionId: id,
    status: "active",
    harness: "codex",
    cwd: `/workspace/${id}`,
    startedAt: "2026-06-08T12:00:00.000Z",
    updatedAt,
    agents: [],
    events: [
      {
        externalEventId: `${id}-session-start`,
        eventType: "SessionStart",
        createdAt: "2026-06-08T12:00:00.000Z",
      },
    ],
    tokenUsageByModel: [],
  };
}

export function makeOversizedSession(id: string): SyncedAgentSession {
  const events = Array.from({ length: 4000 }, (_, index) => ({
    externalEventId: `${id}-event-${index}`,
    eventType: "ToolUse",
    toolName: "Read",
    createdAt: "2026-06-08T12:00:00.000Z",
  }));
  return makeSyncedSession(id, "2026-06-08T12:00:00.000Z", events);
}

export function makeSessionWithLargeTiling(id: string): SyncedAgentSession {
  const segmentCount = MAX_SYNCED_ACTIVITY_SEGMENTS + 1000;
  return {
    ...makeSyncedSession(id, "2026-06-08T12:00:00.000Z", [
      {
        externalEventId: `${id}-event`,
        eventType: "ToolUse",
        toolName: "Read",
        createdAt: "2026-06-08T12:00:00.000Z",
      },
    ]),
    dataRevision: 1,
    activitySegmentRows: Array.from({ length: segmentCount }, (_, index) => ({
      phase: "implement",
      startMs: index * 10,
      endMs: index * 10 + 10,
      confidence: 1,
      evidenceLayers: ["structural"],
      version: 4,
      workItemRef: null,
      subagentId: null,
    })),
  };
}

export function makeUnchunkableOversizedSession(
  id: string,
  updatedAt: string
): SyncedAgentSession {
  return {
    ...makeSyncedSession(id, updatedAt, [
      {
        externalEventId: `${id}-event`,
        eventType: "ToolUse",
        toolName: "Read",
        createdAt: "2026-06-08T12:00:00.000Z",
      },
    ]),
    agents: Array.from({ length: 5000 }, (_, index) => ({
      externalAgentId: `${id}-agent-${index}`,
      name: `agent-${index}`,
      type: "subagent",
      status: "completed",
    })),
  };
}

export function makeMetadataHeavyChunkCandidate(
  id: string
): SyncedAgentSession {
  return {
    ...makeSyncedSession(
      id,
      "2026-06-08T12:00:00.000Z",
      Array.from({ length: 506 }, (_, index) => ({
        externalEventId: `${id}-event-${index}`,
        eventType: "ToolUse",
        toolName: "Read",
        createdAt: "2026-06-08T12:00:00.000Z",
        data: { index, safePayload: "x".repeat(500) },
      }))
    ),
    metadata: {
      messages: Array.from({ length: 506 }, (_, index) => ({
        role: index % 2 === 0 ? "human" : "assistant",
        timestamp: "2026-06-08T12:00:00.000Z",
        text: "x".repeat(1000),
        model: "gpt-5",
      })),
      tokenSeries: Array.from({ length: 506 }, (_, index) => ({
        timestamp: "2026-06-08T12:00:00.000Z",
        model: "gpt-5",
        input: index,
        output: index,
        extra: "x".repeat(500),
      })),
    },
  };
}

export async function flushAgentSessionSync(): Promise<void> {
  await Promise.resolve();
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

export async function pumpSyncDrainTurn(): Promise<void> {
  await flushAgentSessionSync();
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

export async function settleSelfContinuedDrain(
  service: AgentSessionSyncService,
  maxTurns = 200
): Promise<void> {
  for (let turn = 0; turn < maxTurns; turn += 1) {
    if (service.getSyncProgress().caughtUp) {
      return;
    }
    await pumpSyncDrainTurn();
  }
  throw new Error(
    `self-continued drain never reached caught-up after ${maxTurns} turns ` +
      `(last progress: ${JSON.stringify(service.getSyncProgress())})`
  );
}

const SYNC_TELEMETRY_ALLOWED_KEYS = new Set([
  "outcome",
  "payloadBytes",
  "latencyMs",
  "reason",
  "lane",
  "batchId",
  "sessionCount",
  "attempt",
  "payloadShaping",
  "tilingStrippedSessionCount",
  "freshestSessionLagMs",
  "durablyClearedRows",
]);

export function leakedSyncTelemetryKeys(
  events: DesktopSyncBatchEventInput[]
): string[] {
  return events
    .flatMap((event) => Object.keys(event))
    .filter((key) => !SYNC_TELEMETRY_ALLOWED_KEYS.has(key));
}

const EVENT_WAIT_TIMEOUT_MS = 5000;

export async function awaitEvent(
  promise: Promise<void>,
  what: string
): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`timed out waiting for ${what}`)),
          EVENT_WAIT_TIMEOUT_MS
        );
      }),
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

export async function awaitStaleContinuation(
  resumed: Promise<void>,
  what: string
): Promise<void> {
  await awaitEvent(resumed, what);
  await flushAgentSessionSync();
}

export const ROUNDS_PAST_EVERY_FAILURE_BUDGET =
  MAX_CONSECUTIVE_TRANSPORT_TIMEOUTS +
  MAX_CONSECUTIVE_TRANSPORT_ERRORS +
  MAX_CONSECUTIVE_VALIDATION_FAILED;

export const PAST_ANY_LANE_ENVIRONMENTAL_RUNG_MS = LANE_STALL_MAX_RETRY_MS + 1;
