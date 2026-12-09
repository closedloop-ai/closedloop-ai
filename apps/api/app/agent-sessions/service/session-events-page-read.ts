import type {
  SyncedAgentSessionAgent,
  SyncedAgentSessionEvent,
  TokenEventCostPoint,
} from "@repo/api/src/types/agent-session";
import {
  encodeSessionEventCursor,
  type SessionEventCursor,
} from "@repo/api/src/types/agent-session-event-cursor";
import {
  type AgentSessionEventsPage,
  SESSION_EVENTS_PAGE_LIMIT_BOUNDS,
} from "@repo/api/src/types/agent-session-events-page";
import { clampPageLimit } from "@repo/api/src/types/page-limit-bounds";
import { Prisma, withDb } from "@repo/database";
import { turnItemCostBreakpointsMs } from "@repo/lib/sessions/agent-session-detail-projection";
import { z } from "zod";
import { readSessionTokenEventBuckets } from "./session-token-event-buckets";
import {
  reconcileAgentRoster,
  toSyncedAgentRoster,
  toSyncedDetailEvent,
} from "./synced-payload";

export async function readAgentSessionEventsPage(input: {
  organizationId: string;
  id: string;
  cursor?: SessionEventCursor;
  limit?: number;
}): Promise<AgentSessionEventsPage | null> {
  const owned = await readOwnedSessionBreakpointSources(input);
  if (!owned) {
    return null;
  }

  const limit = clampPageLimit(input.limit, SESSION_EVENTS_PAGE_LIMIT_BOUNDS);
  const rows = await withDb((db) =>
    db.agentSessionEvent.findMany({
      where: {
        agentSessionId: input.id,
        ...(input.cursor ? sessionEventCursorWhere(input.cursor) : {}),
      },
      select: {
        externalEventId: true,
        agentExternalId: true,
        eventType: true,
        toolName: true,
        eventCreatedAt: true,
      },
      orderBy: [{ eventCreatedAt: "asc" }, { externalEventId: "asc" }],
      take: limit + 1,
    })
  );

  const events = rows.slice(0, limit).map(toSyncedDetailEvent);
  const last = events.at(-1);
  const nextCursor =
    rows.length > limit && last
      ? encodeSessionEventCursor({
          createdAt: last.createdAt,
          externalEventId: last.externalEventId,
        })
      : null;
  const tokenEventCostBuckets = await readPageTokenEventCostBuckets({
    organizationId: input.organizationId,
    sessionId: input.id,
    events,
    owned,
    fromMs: input.cursor ? Date.parse(input.cursor.createdAt) : undefined,
    beforeMs:
      nextCursor !== null && last ? Date.parse(last.createdAt) : undefined,
  });
  return {
    events,
    ...(nextCursor === null ? {} : { nextCursor }),
    tokenEventCostBuckets,
  };
}

function sessionEventCursorWhere(cursor: SessionEventCursor) {
  const at = new Date(cursor.createdAt);
  return {
    OR: [
      { eventCreatedAt: { gt: at } },
      { eventCreatedAt: at, externalEventId: { gt: cursor.externalEventId } },
    ],
  };
}

type OwnedSessionBreakpointSources = {
  agents: SyncedAgentSessionAgent[];
  messageTimestampsMs: number[];
};

const ownedSessionRowSchema = z.object({
  agents: z.unknown(),
  agentCount: z.number(),
  messageTimestamps: z.unknown(),
});

const messageTimestampsSchema = z.array(z.unknown());

/**
 * The org gate, and the item timestamps a page's buckets must be cut at that
 * the page's own events do not carry: the roster's and every metadata
 * message's. Only the message timestamps leave the database, never the
 * metadata blob a page walk would otherwise re-read once per page.
 */
async function readOwnedSessionBreakpointSources(input: {
  organizationId: string;
  id: string;
}): Promise<OwnedSessionBreakpointSources | null> {
  const rows = await withDb((db) =>
    db.$queryRaw<unknown[]>(Prisma.sql`
      SELECT
        detail.agents AS "agents",
        detail.agent_count AS "agentCount",
        jsonb_path_query_array(
          coalesce(detail.metadata, '{}'::jsonb),
          '$.messages[*].timestamp'
        ) AS "messageTimestamps"
      FROM session_detail detail
      JOIN artifacts artifact ON artifact.id = detail.artifact_id
      WHERE detail.artifact_id = ${input.id}::uuid
        AND artifact.organization_id = ${input.organizationId}::uuid
    `)
  );
  const row = ownedSessionRowSchema.safeParse(rows[0]);
  if (!row.success) {
    return null;
  }
  const timestamps = messageTimestampsSchema.safeParse(
    row.data.messageTimestamps
  );
  return {
    agents: reconcileAgentRoster(
      toSyncedAgentRoster(row.data.agents),
      row.data.agentCount
    ).agents,
    messageTimestampsMs: (timestamps.success ? timestamps.data : []).flatMap(
      (timestamp) => {
        const text = z.string().safeParse(timestamp);
        const ms = text.success ? Date.parse(text.data) : Number.NaN;
        return Number.isFinite(ms) ? [ms] : [];
      }
    ),
  };
}

/**
 * The page's slice of the token-event stream: from the cursor's event to this
 * page's last event (the next cursor), so consecutive pages and the detail's
 * prefix buckets tile the stream with no event counted twice.
 */
async function readPageTokenEventCostBuckets(input: {
  organizationId: string;
  sessionId: string;
  events: readonly SyncedAgentSessionEvent[];
  owned: OwnedSessionBreakpointSources;
  fromMs: number | undefined;
  beforeMs: number | undefined;
}): Promise<TokenEventCostPoint[]> {
  const breakpointsMs = [
    ...turnItemCostBreakpointsMs({
      events: input.events,
      agents: input.owned.agents,
    }),
    ...input.owned.messageTimestampsMs,
  ];
  const buckets = await readSessionTokenEventBuckets({
    organizationId: input.organizationId,
    sessions: [
      {
        sessionId: input.sessionId,
        breakpointsMs,
        ...(input.fromMs === undefined ? {} : { fromMs: input.fromMs }),
        ...(input.beforeMs === undefined ? {} : { beforeMs: input.beforeMs }),
      },
    ],
  });
  return (buckets.get(input.sessionId) ?? []).map(({ tMs, costUsd }) => ({
    tMs,
    costUsd,
  }));
}
