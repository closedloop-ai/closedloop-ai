import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
} from "@repo/api/src/types/agent-session";
import { withDb } from "@repo/database";
import { agentSessionsService } from "@/app/agent-sessions/service";
import { parseDesktopAgentSessionsPayload } from "@/lib/desktop-agent-sessions-schema";

export type ChunkMeta = { index: number; total: number };

export type ChunkSyncContext = {
  organizationId: string;
  userId: string;
  computeTargetId: string;
};

export type PersistedChunkState = {
  eventIds: string[];
  dataRevision: number | null;
  pendingChunkRevision: number | null;
  pendingChunkTotal: number | null;
  pendingChunkReceived: number | null;
};

export function buildEventIds(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `evt-${i}`);
}

export function buildSessionChunk(params: {
  externalSessionId: string;
  name: string;
  eventIds: string[];
  chunk?: ChunkMeta | null;
  dataRevision?: number | null;
  activitySegmentRows?: readonly Record<string, unknown>[];
}): Record<string, unknown> {
  return {
    externalSessionId: params.externalSessionId,
    name: params.name,
    status: "active",
    harness: "claude",
    cwd: "/tmp/wt",
    model: "claude-opus-4",
    startedAt: "2026-06-10T10:00:00.000Z",
    updatedAt: "2026-06-10T11:00:00.000Z",
    ...(params.dataRevision == null
      ? {}
      : { dataRevision: params.dataRevision }),
    ...(params.chunk == null ? {} : { chunk: params.chunk }),
    ...(params.activitySegmentRows === undefined
      ? {}
      : { activitySegmentRows: params.activitySegmentRows }),
    agents: [],
    events: params.eventIds.map((externalEventId) => ({
      externalEventId,
      eventType: "ToolUse",
      toolName: "Read",
      createdAt: "2026-06-10T10:30:00.000Z",
    })),
    tokenUsageByModel: [],
  };
}

export async function ingestChunk(
  context: ChunkSyncContext,
  batchId: string,
  chunk: Record<string, unknown>,
  envelope: {
    schemaVersion?: number;
    syncMode?: AgentSessionSyncMode;
    wantsAcceptedSessionIds?: boolean;
  } = {}
): Promise<string[]> {
  const parsed = parseDesktopAgentSessionsPayload({
    schemaVersion: envelope.schemaVersion ?? AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId,
    syncMode: envelope.syncMode ?? AgentSessionSyncMode.Incremental,
    sessionCount: 1,
    ...(envelope.wantsAcceptedSessionIds === undefined
      ? {}
      : { wantsAcceptedSessionIds: envelope.wantsAcceptedSessionIds }),
    sessions: [chunk],
  });
  if (!parsed.ok) {
    throw new Error(
      `payload failed the cloud ingress contract: ${parsed.reason}`
    );
  }
  const { persistedSessionIds } = await agentSessionsService.upsertSessions(
    context,
    parsed.payload
  );
  return persistedSessionIds;
}

export async function createComputeTarget(
  organizationId: string,
  userId: string,
  machineName: string
): Promise<string> {
  const target = await withDb((db) =>
    db.computeTarget.create({
      data: {
        organizationId,
        userId,
        machineName,
        platform: "darwin",
      },
      select: { id: true },
    })
  );
  return target.id;
}

export async function readPersistedChunkState(
  computeTargetId: string,
  externalSessionId: string
): Promise<PersistedChunkState | null> {
  const detail = await withDb((db) =>
    db.sessionDetail.findUnique({
      where: {
        computeTargetId_externalSessionId: {
          computeTargetId,
          externalSessionId,
        },
      },
      select: {
        artifactId: true,
        dataRevision: true,
        pendingChunkRevision: true,
        pendingChunkTotal: true,
        pendingChunkReceived: true,
      },
    })
  );
  if (!detail) {
    return null;
  }
  const events = await withDb((db) =>
    db.agentSessionEvent.findMany({
      where: { agentSessionId: detail.artifactId },
      select: { externalEventId: true },
    })
  );
  return {
    eventIds: events.map((e) => e.externalEventId).sort(),
    dataRevision: detail.dataRevision,
    pendingChunkRevision: detail.pendingChunkRevision,
    pendingChunkTotal: detail.pendingChunkTotal,
    pendingChunkReceived: detail.pendingChunkReceived,
  };
}

export async function readPersistedTilingStartsMs(
  computeTargetId: string,
  externalSessionId: string
): Promise<number[] | null> {
  const detail = await withDb((db) =>
    db.sessionDetail.findUnique({
      where: {
        computeTargetId_externalSessionId: {
          computeTargetId,
          externalSessionId,
        },
      },
      select: { artifactId: true },
    })
  );
  if (!detail) {
    return null;
  }
  const segments = await withDb((db) =>
    db.agentSessionActivitySegment.findMany({
      where: { agentSessionId: detail.artifactId },
      orderBy: { startMs: "asc" },
      select: { startMs: true },
    })
  );
  return segments.map((segment) => Number(segment.startMs));
}
