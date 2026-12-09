/**
 * ISS-14591: the session detail prices its per-turn and per-phase breakdowns
 * from every token event, summed in Postgres. Before, the read stopped at
 * 10,000 events and a session AT 10,000 already read as capped, so both
 * breakdowns were withheld. Runs on a real Postgres because the aggregation is
 * one `width_bucket` statement the unit doubles do not model.
 */
import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type SyncedAgentSession,
} from "@repo/api/src/types/agent-session";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it, vi } from "vitest";
import { insertTokenEventRows } from "@/__tests__/support/token-event-seed.test-helpers";
import { agentSessionsService } from "@/app/agent-sessions/service";
import { readSessionTokenEventBuckets } from "@/app/agent-sessions/service/session-token-event-buckets";
import {
  createTestOrganization,
  createTestUser,
  joinAmbientTransactionForSessionSyncWrites,
} from "../utils/db-helpers";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const bucketReadHook = vi.hoisted(() => ({
  beforeRead: undefined as (() => Promise<void>) | undefined,
}));

vi.mock(
  "@/app/agent-sessions/service/session-token-event-buckets",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@/app/agent-sessions/service/session-token-event-buckets")
      >();
    return {
      ...actual,
      readSessionTokenEventBuckets: async (
        input: Parameters<typeof actual.readSessionTokenEventBuckets>[0]
      ) => {
        await bucketReadHook.beforeRead?.();
        return actual.readSessionTokenEventBuckets(input);
      },
    };
  }
);

const T0 = Date.UTC(2026, 5, 10, 10, 0, 0);
const COST_PER_EVENT_USD = 0.001;
const INPUT_TOKENS_PER_EVENT = 3;
const PLAN_END_MS = T0 + 15_000;
const SESSION_END_MS = T0 + 60_000;

describeIfDb("ISS-14591 session detail prices every token event", () => {
  it.each([10_000, 10_001])(
    "attributes all %i token events to turns and phases",
    async (count) => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const { organizationId, artifactId } = await seedSession(count);

        const detail = await agentSessionsService.findSessionDetail({
          id: artifactId,
          organizationId,
        });

        const totalUsd = count * COST_PER_EVENT_USD;
        const deltas = (detail?.turnItems ?? []).flatMap((item) =>
          "costDelta" in item && item.costDelta !== undefined
            ? [item.costDelta]
            : []
        );
        expect(deltas.filter((delta) => delta > 0).length).toBeGreaterThan(1);
        expect(deltas.reduce((sum, delta) => sum + delta, 0)).toBeCloseTo(
          totalUsd,
          6
        );

        const phases = detail?.activitySegments ?? [];
        expect(phases.map((phase) => phase.key)).toEqual(
          expect.arrayContaining(["plan", "implement"])
        );
        expect(
          phases.reduce((sum, phase) => sum + phase.costUsd, 0)
        ).toBeCloseTo(totalUsd, 6);
        expect(phases.reduce((sum, phase) => sum + phase.inputTokens, 0)).toBe(
          count * INPUT_TOKENS_PER_EVENT
        );
        expect(detail).not.toHaveProperty("activitySegmentRowsTruncated");
      });
    }
  );

  it("bins phases against the tiling it loaded when a sync replaces it mid-read", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const { organizationId, artifactId } = await seedSession(100);
      const read = () =>
        agentSessionsService.findSessionDetail({
          id: artifactId,
          organizationId,
        });
      const settled = await read();

      bucketReadHook.beforeRead = () => replaceTilingWithOneSpan(artifactId);
      try {
        const raced = await read();
        expect(raced?.activitySegments).toEqual(settled?.activitySegments);
      } finally {
        bucketReadHook.beforeRead = undefined;
      }
    });
  });

  it("reads no token events for a session in another organization", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const { organizationId, artifactId } = await seedSession(3);
      const otherOrganizationId = await createTestOrganization();
      const request = { sessionId: artifactId, breakpointsMs: [0] };

      const own = await readSessionTokenEventBuckets({
        organizationId,
        sessions: [request],
      });
      const foreign = await readSessionTokenEventBuckets({
        organizationId: otherOrganizationId,
        sessions: [request],
      });

      expect(own.get(artifactId)?.length).toBeGreaterThan(0);
      expect(foreign.size).toBe(0);
    });
  });
});

function iso(offsetMs: number): string {
  return new Date(T0 + offsetMs).toISOString();
}

function buildSession(): SyncedAgentSession {
  return {
    externalSessionId: "ext-iss-14591",
    name: "Long token stream",
    status: "inactive",
    harness: "claude",
    cwd: "/tmp/wt",
    model: "claude-opus-4",
    startedAt: iso(0),
    updatedAt: iso(60_000),
    agents: [],
    events: [
      { externalEventId: "p1", eventType: "user_prompt", createdAt: iso(0) },
      {
        externalEventId: "t1",
        eventType: "tool_use",
        toolName: "Bash",
        createdAt: iso(10_000),
      },
      {
        externalEventId: "p2",
        eventType: "user_prompt",
        createdAt: iso(20_000),
      },
      {
        externalEventId: "t2",
        eventType: "tool_use",
        toolName: "Read",
        createdAt: iso(30_000),
      },
    ],
    tokenUsageByModel: [],
    activitySegmentRows: [
      {
        phase: "plan",
        startMs: T0,
        endMs: PLAN_END_MS,
        confidence: 0.9,
        evidenceLayers: ["declared"],
        version: 1,
      },
      {
        phase: "implement",
        startMs: PLAN_END_MS,
        endMs: SESSION_END_MS,
        confidence: 0.6,
        evidenceLayers: [],
        version: 1,
      },
    ],
  };
}

/**
 * `count` events spread from 5s before the first turn to past the last span.
 *
 * One `INSERT … unnest`, not `createMany` (ISS-15049): createMany took 3.4 s
 * for these 10,000 rows at 5-min load 14, and the case outlasted the ambient
 * transaction's 5 s at 17–19. One INSERT of the same rows took 0.2 s.
 */
async function insertTokenEvents(sessionId: string, count: number) {
  const spanMs = 70_000;
  const indexes = Array.from({ length: count }, (_, index) => index);
  await insertTokenEventRows({
    sessionId,
    inputTokens: INPUT_TOKENS_PER_EVENT,
    costs: indexes.map(() => COST_PER_EVENT_USD),
    timestamps: indexes.map((index) =>
      new Date(T0 - 5000 + Math.floor((index * spanMs) / count)).toISOString()
    ),
  });
}

/** A concurrent sync's replacement tiling, which drops the plan/implement boundary. */
async function replaceTilingWithOneSpan(sessionId: string) {
  await withDb(async (db) => {
    await db.agentSessionActivitySegment.deleteMany({
      where: { agentSessionId: sessionId },
    });
    await db.agentSessionActivitySegment.createMany({
      data: {
        agentSessionId: sessionId,
        phase: "implement",
        startMs: BigInt(T0),
        endMs: BigInt(SESSION_END_MS),
        confidence: 0.6,
        evidenceLayers: [],
        classifierVersion: 1,
      },
    });
  });
}

/** A synced session with `count` token events, in the caller's transaction. */
async function seedSession(count: number) {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);
  const computeTarget = await withDb((db) =>
    db.computeTarget.create({
      data: {
        organizationId,
        userId: user.id,
        machineName: "iss-14591",
        platform: "darwin",
      },
      select: { id: true },
    })
  );
  const session = buildSession();
  await agentSessionsService.upsertSessions(
    {
      organizationId,
      userId: user.id,
      computeTargetId: computeTarget.id,
    },
    {
      schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
      batchId: "7c0d2f8e-14d5-4a91-9b6e-591459145914",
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
  await insertTokenEvents(artifactId, count);
  return { organizationId, artifactId };
}
