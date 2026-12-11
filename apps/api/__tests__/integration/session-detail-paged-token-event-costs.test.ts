/**
 * ISS-14591: a session past the detail's event prefix is priced from the
 * detail's `tokenEventCostBuckets` plus every events page's, once the client
 * has paged the whole stream. Runs on a real Postgres because the buckets are
 * cut in one `width_bucket` statement per read and the pages tile the stream by
 * timestamp range, which only the real keyset and SQL can show.
 */
import { DEFAULT_HUMAN_ACTOR_COLOR_TOKEN } from "@repo/api/src/agent-session-user-color";
import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  type AgentSessionDetail,
  AgentSessionSyncMode,
  type SyncedAgentSession,
  type SyncedAgentSessionEvent,
  type TokenEventCostPoint,
  type TurnItem,
} from "@repo/api/src/types/agent-session";
import { SESSION_DETAIL_EVENT_MAX_ROWS } from "@repo/api/src/types/agent-session-detail-limits";
import { decodeSessionEventCursor } from "@repo/api/src/types/agent-session-event-cursor";
import {
  type AgentSessionEventsPage,
  SESSION_EVENTS_PAGE_LIMIT_BOUNDS,
} from "@repo/api/src/types/agent-session-events-page";
import { withDb } from "@repo/database";
import { requireIndexPredicate } from "@repo/database/__tests__/test-helpers/explain-plan";
import { keys } from "@repo/database/keys";
import { projectAgentSessionTurnItemsFromEvents } from "@repo/lib/sessions/agent-session-detail-projection";
import { v7 as uuidv7 } from "uuid";
import { describe, expect, it } from "vitest";
import { explainCapturedStatement } from "@/__tests__/support/captured-statement-plan.test-helpers";
import {
  matching,
  observeStatements,
} from "@/__tests__/support/db-statement-observer";
import { insertTokenEventRows } from "@/__tests__/support/token-event-seed.test-helpers";
import { analyzeOnSeedingConnection } from "@/__tests__/utils/fixture-db";
import { agentSessionsService } from "@/app/agent-sessions/service";
import { readAgentSessionEventsPage } from "@/app/agent-sessions/service/session-events-page-read";
import {
  createTestOrganization,
  createTestUser,
  joinAmbientTransactionForSessionSyncWrites,
} from "../utils/db-helpers";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const T0 = Date.UTC(2026, 5, 10, 10, 0, 0);
const EVENT_COUNT = SESSION_DETAIL_EVENT_MAX_ROWS + 4500;
const EVENT_SPACING_MS = 10;
/** The first event past the prefix shares the last prefix event's instant. */
const TIED_INDEX = SESSION_DETAIL_EVENT_MAX_ROWS;
/** Denser than the events, so a bucket can hold spend from both sides of an item. */
const TOKEN_EVENT_COUNT = 21_000;
const TOKEN_SPACING_MS = 7;
/** Ingest keeps a session's first 100 messages; these run past the prefix. */
const MESSAGE_COUNT = 100;
const MESSAGE_SPACING_MS = 1410;
/**
 * A human and an assistant message inside the paged range, each just after a
 * tool event, so spend either side of one belongs to different turns.
 */
const PAGED_MESSAGE_INDEXES = [90, 93];
const TX_OPTIONS = { maxWait: 2000, timeout: 20_000 };

describeIfDb("ISS-14591 paged session detail prices every token event", () => {
  it("attributes the same per-turn cost from prefix and page buckets as from the raw token events", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const { organizationId, artifactId } = await seedPagedSession();

      const detail = await agentSessionsService.findSessionDetail({
        id: artifactId,
        organizationId,
      });
      if (!detail) {
        throw new Error("detail missing");
      }
      expect(detail.eventsTruncated).toBe(true);
      expect(detail.events).toHaveLength(SESSION_DETAIL_EVENT_MAX_ROWS);

      const pages = await walkPages(organizationId, detail);
      const pageEvents = pages.flatMap((page) => page.events);
      expect(detail.events.length + pageEvents.length).toBe(EVENT_COUNT);

      const buckets = [
        ...(detail.tokenEventCostBuckets ?? []),
        ...pages.flatMap((page) => page.tokenEventCostBuckets ?? []),
      ];
      const raw = await readRawTokenEventCostPoints(artifactId);
      expect(sumCost(buckets)).toBeCloseTo(sumCost(raw), 9);
      expect(buckets.length).toBeLessThan(raw.length);

      const events = [...detail.events, ...pageEvents];
      const fromBuckets = projectUnion(detail, events, buckets);
      const fromRaw = projectUnion(detail, events, raw);
      expect(fromBuckets.map(costOf)).toEqual(fromRaw.map(costOf));
      const pricedPastPrefix = fromBuckets.filter(
        (item) =>
          "costDelta" in item &&
          (item.costDelta ?? 0) > 0 &&
          item.tMs > Date.parse(detail.events.at(-1)?.createdAt ?? "")
      );
      expect(pricedPastPrefix.length).toBeGreaterThan(0);
    }, TX_OPTIONS);
  });

  it("seeks a page's token-event range on the event-time index", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const { organizationId, artifactId } = await seedPagedSession();
      // Without statistics over the seed, the planner costs the session as one
      // row and seeks on agent_session_id alone, whatever the read's shape
      // (ISS-15015).
      await withDb((db) =>
        analyzeOnSeedingConnection(
          db,
          PAGED_SEED_TABLES,
          "the ISS-14591 page bucket-read plan guard"
        )
      );
      const detail = await agentSessionsService.findSessionDetail({
        id: artifactId,
        organizationId,
      });
      const last = detail?.events.at(-1);
      if (!last) {
        throw new Error("detail missing");
      }
      const { statements } = await observeStatements(() =>
        readAgentSessionEventsPage({
          organizationId,
          id: artifactId,
          cursor: {
            createdAt: last.createdAt,
            externalEventId: last.externalEventId,
          },
          limit: SESSION_EVENTS_PAGE_LIMIT_BOUNDS.maxLimit,
        })
      );
      const [bucketRead] = matching(statements, TOKEN_EVENT_BUCKET_READ);
      if (!bucketRead) {
        throw new Error("the page issued no token-event bucket read");
      }
      const plan = await explainCapturedStatement(
        bucketRead,
        "the page's token-event bucket read"
      );
      expect(requireIndexPredicate(plan, TOKEN_EVENTS_TABLE)).toContain(
        "event_created_at >="
      );
    }, TX_OPTIONS);
  });
});

async function walkPages(
  organizationId: string,
  detail: AgentSessionDetail
): Promise<AgentSessionEventsPage[]> {
  const pages: AgentSessionEventsPage[] = [];
  const last = detail.events.at(-1);
  let cursor = last
    ? { createdAt: last.createdAt, externalEventId: last.externalEventId }
    : undefined;
  while (cursor) {
    const page = await readAgentSessionEventsPage({
      organizationId,
      id: detail.id,
      cursor,
      limit: SESSION_EVENTS_PAGE_LIMIT_BOUNDS.maxLimit,
    });
    if (!page) {
      throw new Error("page missing");
    }
    pages.push(page);
    cursor = page.nextCursor
      ? (decodeSessionEventCursor(page.nextCursor) ?? undefined)
      : undefined;
  }
  return pages;
}

function projectUnion(
  detail: AgentSessionDetail,
  events: SyncedAgentSessionEvent[],
  tokenEvents: TokenEventCostPoint[]
): TurnItem[] {
  return projectAgentSessionTurnItemsFromEvents({
    sessionId: detail.id,
    harness: "claude",
    primaryModel: null,
    humanActor: { name: null, color: DEFAULT_HUMAN_ACTOR_COLOR_TOKEN },
    agents: detail.agents,
    events,
    metadata: detail.metadata,
    tokenUsageByModel: detail.tokenUsageByModel,
    tokenEvents,
  });
}

/** Rounded so two summation orders of the same cents compare equal. */
function costOf(item: TurnItem): { delta: number | null; cum: number | null } {
  const delta = "costDelta" in item ? item.costDelta : undefined;
  const cum = "cum" in item ? item.cum : undefined;
  return {
    delta: delta === undefined ? null : Math.round(delta * 1e9),
    cum: cum === undefined ? null : Math.round(cum * 1e9),
  };
}

function sumCost(points: readonly TokenEventCostPoint[]): number {
  return points.reduce((sum, point) => sum + point.costUsd, 0);
}

async function readRawTokenEventCostPoints(
  sessionId: string
): Promise<TokenEventCostPoint[]> {
  const rows = await withDb((db) =>
    db.agentSessionTokenEvent.findMany({
      where: { agentSessionId: sessionId },
      select: { eventCreatedAt: true, estimatedCost: true },
    })
  );
  return rows.map((row) => ({
    tMs: row.eventCreatedAt.getTime(),
    costUsd: Number(row.estimatedCost ?? 0),
  }));
}

function eventCreatedAt(index: number): Date {
  const slot = index === TIED_INDEX ? index - 1 : index;
  return new Date(T0 + slot * EVENT_SPACING_MS);
}

function buildSession(): SyncedAgentSession {
  const iso = (offsetMs: number) => new Date(T0 + offsetMs).toISOString();
  return {
    externalSessionId: "ext-iss-14591-paged",
    name: "Paged token stream",
    status: "inactive",
    harness: "claude",
    cwd: "/tmp/wt",
    model: "claude-opus-4",
    startedAt: iso(0),
    updatedAt: iso(EVENT_COUNT * EVENT_SPACING_MS),
    agents: [
      {
        externalAgentId: "agent-sub",
        name: "explorer",
        type: "subagent",
        status: "completed",
        startedAt: iso(40_000),
        endedAt: iso(125_000),
      },
    ],
    events: [],
    metadata: {
      messages: Array.from({ length: MESSAGE_COUNT }, (_, index) => ({
        role: index % 2 === 0 ? "human" : "assistant",
        timestamp: iso(5 + index * MESSAGE_SPACING_MS),
        text: `message ${index}`,
      })),
    },
    tokenUsageByModel: [],
  };
}

/** A synced session with every stream seeded past the detail prefix. */
async function seedPagedSession() {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);
  const computeTarget = await withDb((db) =>
    db.computeTarget.create({
      data: {
        organizationId,
        userId: user.id,
        machineName: "iss-14591-paged",
        platform: "darwin",
      },
      select: { id: true },
    })
  );
  const session = buildSession();
  await agentSessionsService.upsertSessions(
    { organizationId, userId: user.id, computeTargetId: computeTarget.id },
    {
      schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
      batchId: "2b4e6f80-14d5-4a91-9b6e-591459145915",
      syncMode: AgentSessionSyncMode.Incremental,
      sessionCount: 1,
      sessions: [session],
    }
  );
  const { artifactId } = await withDb((db) =>
    db.sessionDetail.findUniqueOrThrow({
      where: {
        computeTargetId_externalSessionId: {
          computeTargetId: computeTarget.id,
          externalSessionId: session.externalSessionId,
        },
      },
      select: { artifactId: true },
    })
  );
  // One `INSERT … unnest` per stream, not chunked `createMany` (ISS-15049):
  // createMany took 7.3 s for these two streams at 5-min load 14, and the
  // case outlasted its 20 s transaction at 17–19.
  const events = Array.from({ length: EVENT_COUNT }, (_, i) => i);
  await withDb(
    (db) => db.$executeRaw`
      INSERT INTO agent_session_events (
        id, agent_session_id, external_event_id, event_type, tool_name,
        event_created_at
      )
      SELECT seed.id, ${artifactId}::uuid, seed.external_event_id,
        seed.event_type, seed.tool_name, seed.event_created_at
      FROM unnest(
        ${events.map(() => uuidv7())}::uuid[],
        ${events.map((i) => `evt-${String(i).padStart(5, "0")}`)}::text[],
        ${events.map((i) => (i % 7 === 0 ? "user_prompt" : "tool_use"))}::text[],
        ${events.map((i) => (i % 7 === 0 ? null : "Read"))}::text[],
        ${events.map((i) => eventCreatedAt(i).toISOString())}::timestamp[]
      ) AS seed(id, external_event_id, event_type, tool_name, event_created_at)`
  );
  const tokenEvents = Array.from({ length: TOKEN_EVENT_COUNT }, (_, i) => i);
  await insertTokenEventRows({
    sessionId: artifactId,
    inputTokens: 1,
    costs: tokenEvents.map((i) => 0.001 * (1 + (i % 5))),
    timestamps: tokenEvents.map((i) =>
      new Date(T0 - 50 + i * TOKEN_SPACING_MS + (i % 3)).toISOString()
    ),
  });
  // Spend at the exact instant the prefix and the first page share, which the
  // two must count once between them; and spend on both sides of a human and an
  // assistant message past the prefix, inside one gap between two events, which
  // only a page bucket cut at the message's timestamp attributes apart.
  const pinned = [
    { id: "te-boundary", at: eventCreatedAt(TIED_INDEX).getTime() },
    ...PAGED_MESSAGE_INDEXES.flatMap((index) => {
      const messageMs = T0 + 5 + index * MESSAGE_SPACING_MS;
      return [
        { id: `te-before-message-${index}`, at: messageMs - 3 },
        { id: `te-after-message-${index}`, at: messageMs + 2 },
      ];
    }),
  ];
  await withDb((db) =>
    db.agentSessionTokenEvent.createMany({
      data: pinned.map((point) => ({
        agentSessionId: artifactId,
        externalEventId: point.id,
        model: "claude-opus-4",
        estimatedCost: 0.5,
        eventCreatedAt: new Date(point.at),
      })),
    })
  );
  return { organizationId, artifactId };
}

const TOKEN_EVENTS_TABLE = "agent_session_token_events";
const PAGED_SEED_TABLES = [
  TOKEN_EVENTS_TABLE,
  "agent_session_events",
  "session_detail",
];
const TOKEN_EVENT_BUCKET_READ = /agent_session_token_events[\s\S]*width_bucket/;
