import { ACTIVITY_PHASE } from "@repo/api/src/types/activity-phase";
import type { BranchPageDetail } from "@repo/api/src/types/branch";
import { BranchPhaseAttributionCompletenessReason } from "@repo/api/src/types/branch-phase-attribution";
import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import {
  expectedSpanSumParity,
  SPAN_SUM_PARITY_EVENTS,
  SPAN_SUM_PARITY_SPANS,
  SPAN_SUM_PARITY_T0,
  spanSumParityGrain,
} from "@repo/lib/branches/__tests__/span-sum-parity-fixture";
import {
  type ActivitySegmentSpan,
  type ActivitySpendEvent,
  attributeBranchSessionActivity,
} from "@repo/lib/branches/activity-attribution";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestSessionDetail,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { attachBranchActivitySegments } from "./activity-segments";
import { numberFromDecimal } from "./session-usage-window";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const T0 = SPAN_SUM_PARITY_T0;

describeIfDb("attachBranchActivitySegments against Postgres", () => {
  it("never returns another organization's evidence", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const { id: userId } = await createTestUser(organizationId);
      const mine = await createTestSessionDetail({
        organizationId,
        userId,
        label: "org-scope-mine",
      });

      const otherOrganizationId = await createTestOrganization();
      const { id: otherUserId } = await createTestUser(otherOrganizationId);
      const theirs = await createTestSessionDetail({
        organizationId: otherOrganizationId,
        userId: otherUserId,
        label: "org-scope-theirs",
      });

      for (const sessionId of [mine, theirs]) {
        await seedSpans(sessionId, [
          { startMs: 0, endMs: 1000, phase: ACTIVITY_PHASE.Implement },
        ]);
        await seedEvents(sessionId, [
          { tMs: 500, costUsd: "1.000000", inputTokens: 1 },
        ]);
      }

      const sessions = [session(mine), session(theirs)];
      await attachBranchActivitySegments(
        withDbClient(),
        organizationId,
        sessions
      );

      expect(sessions[0].activitySegments?.[0]?.costUsd).toBe(1);

      expect(sessions[1].activitySegments).toBeUndefined();
    });
  });

  it("produces exactly what the shared attribution kernel produces", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const { id: userId } = await createTestUser(organizationId);
      const sessionA = await createTestSessionDetail({
        organizationId,
        userId,
        label: "parity-a",
      });
      const sessionB = await createTestSessionDetail({
        organizationId,
        userId,
        label: "parity-b",
      });

      await seedSpans(sessionA, [
        { startMs: 0, endMs: 1000, phase: ACTIVITY_PHASE.Implement },
        { startMs: 1000, endMs: 2000, phase: ACTIVITY_PHASE.Review },
        { startMs: 5000, endMs: 7000, phase: ACTIVITY_PHASE.Implement },
        { startMs: 6000, endMs: 8000, phase: ACTIVITY_PHASE.Review },

        { startMs: 9000, endMs: 9000, phase: ACTIVITY_PHASE.Other },
      ]);
      await seedSpans(sessionB, [
        { startMs: 0, endMs: 1000, phase: ACTIVITY_PHASE.Implement },
      ]);

      await seedEvents(sessionA, [
        { tMs: 0, costUsd: "0.000001", inputTokens: 1 },
        { tMs: 999, costUsd: "0.250000", inputTokens: 2 },

        { tMs: 1000, costUsd: "0.100000", inputTokens: 4 },

        { tMs: 3000, costUsd: "9.000000", inputTokens: 8 },

        { tMs: 6500, costUsd: "0.500000", inputTokens: 16 },

        { tMs: 5100, costUsd: null, inputTokens: 32 },

        { tMs: 5200, costUsd: "0", inputTokens: 64 },

        {
          tMs: 1500,
          costUsd: "0.300000",
          inputTokens: 256,
          externalEventId: "",
        },
      ]);
      await seedEvents(sessionB, [
        { tMs: 500, costUsd: "1.000000", inputTokens: 128 },
      ]);

      const sessions = [session(sessionA), session(sessionB)];
      const reasons = await attachBranchActivitySegments(
        withDbClient(),
        organizationId,
        sessions
      );

      const expected = await kernelReference([sessionA, sessionB]);
      expect(spanSumParityGrain(sessions[0].activitySegments)).toEqual(
        spanSumParityGrain(expected.get(sessionA))
      );
      expect(spanSumParityGrain(sessions[1].activitySegments)).toEqual(
        spanSumParityGrain(expected.get(sessionB))
      );

      expect(reasons).toEqual([
        BranchPhaseAttributionCompletenessReason.MalformedEvidence,
      ]);
    });
  });

  it("tiles the shared span-sum fixture the desktop reader is held to (ISS-14684)", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const { id: userId } = await createTestUser(organizationId);
      const sessionId = await createTestSessionDetail({
        organizationId,
        userId,
        label: "span-sum-parity",
      });
      await seedSpans(sessionId, [...SPAN_SUM_PARITY_SPANS]);
      await seedEvents(
        sessionId,
        SPAN_SUM_PARITY_EVENTS.map((event) => ({ ...event }))
      );

      const sessions = [session(sessionId)];
      await attachBranchActivitySegments(
        withDbClient(),
        organizationId,
        sessions
      );

      expect(spanSumParityGrain(sessions[0].activitySegments)).toEqual(
        expectedSpanSumParity(SEEDED_SPAN_CONFIDENCE)
      );
    });
  });

  it("returns span-grain rows however many events a span covers", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const { id: userId } = await createTestUser(organizationId);
      const sessionId = await createTestSessionDetail({
        organizationId,
        userId,
        label: "span-grain",
      });
      await seedSpans(sessionId, [
        { startMs: 0, endMs: 100_000, phase: ACTIVITY_PHASE.Implement },
        { startMs: 100_000, endMs: 200_000, phase: ACTIVITY_PHASE.Review },
      ]);
      await seedEvents(
        sessionId,
        Array.from({ length: EVENTS_PER_SPAN * 2 }, (_, index) => ({
          tMs: index * (200_000 / (EVENTS_PER_SPAN * 2)),
          costUsd: "0.000123",
          inputTokens: 1,
        }))
      );

      const counted = countingClient();
      const sessions = [session(sessionId)];
      await attachBranchActivitySegments(
        counted.client,
        organizationId,
        sessions
      );

      expect(counted.statements()).toBe(1);
      expect(counted.rows()).toHaveLength(5);
      const expected = await kernelReference([sessionId]);
      expect(spanSumParityGrain(sessions[0].activitySegments)).toEqual(
        spanSumParityGrain(expected.get(sessionId))
      );
    });
  });

  it("places events in overlapping spans in work linear in events plus spans (ISS-15079)", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const { id: userId } = await createTestUser(organizationId);
      await seedSessionsAfterAnalyze(organizationId, userId);
      const sessionId = await createTestSessionDetail({
        organizationId,
        userId,
        label: "overlap-scale",
      });
      const spans: { startMs: number; endMs: number; phase: string }[] =
        Array.from({ length: SCALE_SPAN_COUNT }, (_, index) => ({
          startMs: index * SCALE_SPAN_MS,
          endMs: (index + 1) * SCALE_SPAN_MS,
          phase: ACTIVITY_PHASE.Implement,
        }));
      // One overlapping pair puts the whole session on the overlap path.
      spans.push({
        startMs: SCALE_SPAN_MS / 2,
        endMs: SCALE_SPAN_MS * 3,
        phase: ACTIVITY_PHASE.Review,
      });
      await seedSpans(sessionId, spans);
      const timelineMs = SCALE_SPAN_COUNT * SCALE_SPAN_MS;
      await seedEvents(
        sessionId,
        Array.from({ length: SCALE_EVENT_COUNT }, (_, index) => ({
          tMs: Math.floor((index * timelineMs) / SCALE_EVENT_COUNT),
          costUsd: "0.000100",
          inputTokens: 1,
        }))
      );

      const counted = countingClient();
      const sessions = [session(sessionId)];
      await attachBranchActivitySegments(
        counted.client,
        organizationId,
        sessions
      );

      expect(counted.statements()).toBe(1);
      const expected = await kernelReference([sessionId]);
      expect(spanSumParityGrain(sessions[0].activitySegments)).toEqual(
        spanSumParityGrain(expected.get(sessionId))
      );
      // events x spans is 3M here; a per-event span scan visits about half.
      const inputRows = spans.length + SCALE_EVENT_COUNT;
      expect(await rowVisits(counted.lastStatement())).toBeLessThan(
        inputRows * ROW_VISITS_PER_INPUT_ROW
      );
    });
  });

  it("reports an invalid event and keeps it out of every span", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const { id: userId } = await createTestUser(organizationId);
      const sessionId = await createTestSessionDetail({
        organizationId,
        userId,
        label: "invalid-event",
      });
      await seedSpans(sessionId, [
        { startMs: 0, endMs: 1000, phase: ACTIVITY_PHASE.Implement },
      ]);
      await seedEvents(sessionId, [
        { tMs: 100, costUsd: "0.200000", inputTokens: 1 },
        { tMs: 200, costUsd: "0.400000", inputTokens: 2, outputTokens: -1 },
      ]);

      await withDb(
        (db) =>
          db.$executeRaw`
          INSERT INTO agent_session_token_events
            (id, agent_session_id, external_event_id, model, event_created_at)
          VALUES
            (gen_random_uuid(), ${sessionId}::uuid, 'evt-infinite',
             'claude-opus-5', 'infinity')
        `
      );

      const sessions = [session(sessionId)];
      const reasons = await attachBranchActivitySegments(
        withDbClient(),
        organizationId,
        sessions
      );

      expect(reasons).toEqual([
        BranchPhaseAttributionCompletenessReason.PricingIncomplete,
      ]);
      expect(sessions[0].activitySegments?.[0]).toMatchObject({
        costUsd: 0.2,
        inputTokens: 1,
        outputTokens: 0,
      });
    });
  });
});

const SEEDED_SPAN_CONFIDENCE = 0.9;

const EVENTS_PER_SPAN = 250;

const SCALE_SPAN_COUNT = 1000;
const SCALE_SPAN_MS = 100;
const SCALE_EVENT_COUNT = 3000;
/** Generous for a handful of sorts and scans; far below events x spans. */
const ROW_VISITS_PER_INPUT_ROW = 25;

function countingClient() {
  const inner = withDbClient();
  let statements = 0;
  let lastStatement: Prisma.Sql | undefined;
  const rows: { rowKind: string }[] = [];
  const client = {
    $queryRaw: async (...args: unknown[]) => {
      statements += 1;
      lastStatement = sqlStatement.parse(args[0]);
      const returned = (await (
        inner.$queryRaw as (...a: unknown[]) => Promise<unknown[]>
      )(...args)) as { rowKind: string }[];
      rows.push(...returned);
      return returned;
    },
  } as unknown as Parameters<typeof attachBranchActivitySegments>[0];
  return {
    client,
    statements: () => statements,
    rows: () => rows,
    lastStatement: () => {
      if (!lastStatement) {
        throw new Error("no statement was issued");
      }
      return lastStatement;
    },
  };
}

const sqlStatement = z.instanceof(Prisma.Sql);

type PlanNode = {
  "Actual Rows": number;
  "Actual Loops": number;
  "Rows Removed by Filter"?: number;
  Plans?: PlanNode[];
};

const planNode: z.ZodType<PlanNode> = z.lazy(() =>
  z.object({
    "Actual Rows": z.number(),
    "Actual Loops": z.number(),
    "Rows Removed by Filter": z.number().optional(),
    Plans: z.array(planNode).optional(),
  })
);

const explainOutput = z
  .array(z.object({ "QUERY PLAN": z.array(z.object({ Plan: planNode })) }))
  .length(1);

/**
 * Rows every plan node emitted or filtered away, across all its loops: the
 * work a correlated per-event scan multiplies.
 */
async function rowVisits(statement: Prisma.Sql): Promise<number> {
  const output = await withDb((db) =>
    db.$queryRawUnsafe(
      `EXPLAIN (ANALYZE, FORMAT JSON) ${statement.text}`,
      ...statement.values
    )
  );
  const [{ "QUERY PLAN": plans }] = explainOutput.parse(output);
  return plans.reduce((total, { Plan }) => total + nodeRowVisits(Plan), 0);
}

function nodeRowVisits(node: PlanNode): number {
  const own =
    (node["Actual Rows"] + (node["Rows Removed by Filter"] ?? 0)) *
    node["Actual Loops"];
  return (node.Plans ?? []).reduce(
    (total, child) => total + nodeRowVisits(child),
    own
  );
}

function withDbClient(): Parameters<typeof attachBranchActivitySegments>[0] {
  return {
    $queryRaw: (...args: unknown[]) =>
      withDb((db) =>
        (db.$queryRaw as (...a: unknown[]) => Promise<unknown>)(...args)
      ),
  } as unknown as Parameters<typeof attachBranchActivitySegments>[0];
}

async function kernelReference(sessionIds: string[]) {
  const byId = new Map<
    string,
    ReturnType<typeof attributeBranchSessionActivity>
  >();
  for (const sessionId of sessionIds) {
    const spanRows = await withDb((db) =>
      db.agentSessionActivitySegment.findMany({
        where: { agentSessionId: sessionId },
        orderBy: [{ agentSessionId: "asc" }, { startMs: "asc" }],
      })
    );
    const eventRows = await withDb((db) =>
      db.agentSessionTokenEvent.findMany({
        where: { agentSessionId: sessionId },
        orderBy: [
          { agentSessionId: "asc" },
          { eventCreatedAt: "asc" },
          { externalEventId: "asc" },
        ],
      })
    );
    const spans: ActivitySegmentSpan[] = spanRows.map((row) => ({
      phase: row.phase,
      startMs: Number(row.startMs),
      endMs: Number(row.endMs),
      confidence: row.confidence,
    }));
    const events: ActivitySpendEvent[] = eventRows.map((row) => ({
      tMs: row.eventCreatedAt.getTime(),
      costUsd: numberFromDecimal(row.estimatedCost),
      inputTokens: Number(row.inputTokens),
      outputTokens: Number(row.outputTokens),
      cacheReadTokens: Number(row.cacheReadTokens),
      cacheWriteTokens: Number(row.cacheWriteTokens),
      ...(row.externalEventId ? { sourceId: row.externalEventId } : {}),
    }));
    byId.set(
      sessionId,
      attributeBranchSessionActivity(spans, events).map((s) => ({ ...s }))
    );
  }
  return byId;
}

function seedSpans(
  agentSessionId: string,
  spans: { startMs: number; endMs: number; phase: string }[]
): Promise<unknown> {
  return withDb((db) =>
    db.agentSessionActivitySegment.createMany({
      data: spans.map((span) => ({
        agentSessionId,
        phase: span.phase,
        startMs: BigInt(T0 + span.startMs),
        endMs: BigInt(T0 + span.endMs),
        confidence: SEEDED_SPAN_CONFIDENCE,
        evidenceLayers: [],
        classifierVersion: 1,
      })),
    })
  );
}

async function seedSessionsAfterAnalyze(
  organizationId: string,
  userId: string
): Promise<void> {
  await withDb((db) => db.$executeRaw`ANALYZE artifacts, session_detail`);
  const otherOrganizationId = await createTestOrganization();
  const { id: otherUserId } = await createTestUser(otherOrganizationId);
  const unrelatedSessionId = await createTestSessionDetail({
    organizationId: otherOrganizationId,
    userId: otherUserId,
    label: "planner-decoy-foreign",
  });
  await seedEvents(unrelatedSessionId, [
    { tMs: 0, costUsd: "0.000100", inputTokens: 1 },
  ]);
  await withDb(async (db) => {
    await db.agentSessionTokenEvent.deleteMany({
      where: { agentSessionId: unrelatedSessionId },
    });
    await db.$executeRaw`ANALYZE agent_session_token_events`;
  });
  for (let index = 0; index < 24; index += 1) {
    await createTestSessionDetail({
      organizationId,
      userId,
      label: `planner-decoy-${index}`,
    });
  }
}

function seedEvents(
  agentSessionId: string,
  events: {
    tMs: number;
    costUsd: string | null;
    inputTokens: number;
    externalEventId?: string;
    outputTokens?: number;
  }[]
): Promise<unknown> {
  return withDb((db) =>
    db.agentSessionTokenEvent.createMany({
      data: events.map((event, index) => ({
        agentSessionId,
        externalEventId:
          event.externalEventId ?? `evt-${agentSessionId}-${index}`,
        model: "claude-opus-5",
        inputTokens: BigInt(event.inputTokens),
        outputTokens: BigInt(event.outputTokens ?? 0),
        cacheReadTokens: 0n,
        cacheWriteTokens: 0n,
        estimatedCost: event.costUsd,
        eventCreatedAt: new Date(T0 + event.tMs),
      })),
    })
  );
}

function session(sessionId: string): BranchPageDetail["sessions"][number] {
  return {
    sessionId,
    slug: null,
    name: null,
    harness: "codex",
    startedAt: "2026-06-01T00:00:00.000Z",
    endedAt: "2026-06-01T00:01:00.000Z",
    isPrimary: false,
    estimatedCostUsd: 1,
    inputTokens: 1,
    outputTokens: 1,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    ownerUserName: null,
  };
}
