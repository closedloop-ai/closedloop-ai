import { InsightsPeriod, InsightsScope } from "@repo/api/src/types/insights";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  matching,
  type ObservedStatement,
  observeStatements,
} from "@/__tests__/support/db-statement-observer";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { insightsService } from "@/app/insights/service";
import {
  fetchEventTypeBuckets,
  fetchEventVolume,
  fetchToolUsageBuckets,
} from "@/app/insights/service/event-queries";
import type { InsightsScopeContext } from "@/app/insights/service/scope";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const WINDOW_START = new Date("2026-06-01T00:00:00.000Z");
const WINDOW_END = new Date("2026-06-30T00:00:00.000Z");
const WINDOW_DAYS = 30;
const OUT_OF_WINDOW = new Date("2026-01-15T00:00:00.000Z");
const EVENT_TYPES = ["tool_use", "assistant_message", "user_message"];

const TOOL_NAMES = ["Read", "Edit"];
const EVENTS_TABLE_PATTERN = /agent_session_events/;
const SORTED_TOOL_NAMES = [...TOOL_NAMES].sort();

type Corpus = { sessions: number; eventsPerSession: number };

const SMALL: Corpus = { sessions: 3, eventsPerSession: 5 };
const LARGER: Corpus = { sessions: 6, eventsPerSession: 20 };

describeIfDb("insights event aggregations", () => {
  it("returns one point per window day at both corpus sizes", async () => {
    const small = await withCorpus(SMALL, (ctx) =>
      fetchEventVolume(ctx, WINDOW_START, WINDOW_END, "UTC")
    );
    const larger = await withCorpus(LARGER, (ctx) =>
      fetchEventVolume(ctx, WINDOW_START, WINDOW_END, "UTC")
    );

    expect(small.points).toHaveLength(WINDOW_DAYS);
    expect(larger.points).toHaveLength(WINDOW_DAYS);
    expect(small.series).toEqual([{ key: "events", label: "Events" }]);

    expect(larger.points[0].values.events).toBe(LARGER.sessions);
    expect(small.points[0].values.events).toBe(SMALL.sessions);
  });

  it("counts every in-window event and no out-of-window event", async () => {
    const small = await withCorpus(SMALL, async (ctx) =>
      sumOf(await fetchEventTypeBuckets(ctx, WINDOW_START, WINDOW_END))
    );
    const larger = await withCorpus(LARGER, async (ctx) =>
      sumOf(await fetchEventTypeBuckets(ctx, WINDOW_START, WINDOW_END))
    );

    expect(small).toBe(15);
    expect(larger).toBe(120);
  });

  it("returns at most one bucket per event type however many events exist", async () => {
    const small = await withCorpus(SMALL, (ctx) =>
      fetchEventTypeBuckets(ctx, WINDOW_START, WINDOW_END)
    );
    const larger = await withCorpus(LARGER, (ctx) =>
      fetchEventTypeBuckets(ctx, WINDOW_START, WINDOW_END)
    );

    expect(small).toHaveLength(EVENT_TYPES.length);
    expect(larger).toHaveLength(EVENT_TYPES.length);
    expect(larger.reduce((total, bucket) => total + bucket.value, 0)).toBe(120);
  });

  it("returns at most one bucket per tool however many events exist", async () => {
    const small = await withCorpus(SMALL, (ctx) =>
      fetchToolUsageBuckets(ctx, WINDOW_START, WINDOW_END)
    );
    const larger = await withCorpus(LARGER, (ctx) =>
      fetchToolUsageBuckets(ctx, WINDOW_START, WINDOW_END)
    );

    expect(small).toHaveLength(TOOL_NAMES.length);
    expect(larger).toHaveLength(TOOL_NAMES.length);
    expect(labelled(small)).toEqual(SORTED_TOOL_NAMES);
    expect(labelled(larger)).toEqual(SORTED_TOOL_NAMES);

    expect(countsByLabel(small)).toEqual({ Read: 3, Edit: 3 });
    expect(countsByLabel(larger)).toEqual({ Read: 24, Edit: 18 });
  });

  it("excludes another organization's tool events from the same window", async () => {
    const scoped = await autoRollbackTransaction(async () => {
      const ctx = await seedCorpus(SMALL);
      await seedCorpus(LARGER);
      return await fetchToolUsageBuckets(ctx, WINDOW_START, WINDOW_END);
    });

    expect(countsByLabel(scoped)).toEqual({ Read: 3, Edit: 3 });
  });

  it("probes only sessions whose last activity reaches the window", async () => {
    const scoped = await autoRollbackTransaction(async () => {
      const ctx = await seedCorpus(SMALL);
      await withDb(async (db) => {
        const [stale] = await db.sessionDetail.findMany({
          where: { artifact: { organizationId: ctx.organizationId } },
          select: { artifactId: true },
          take: 1,
        });
        await db.sessionDetail.update({
          where: { artifactId: stale.artifactId },
          data: { lastActivityAt: OUT_OF_WINDOW },
          select: { artifactId: true },
        });
      });
      return sumOf(await fetchEventTypeBuckets(ctx, WINDOW_START, WINDOW_END));
    });

    expect(scoped).toBe(10);
  });

  it("excludes another organization's events from the same window", async () => {
    const scoped = await autoRollbackTransaction(async () => {
      const ctx = await seedCorpus(SMALL);
      await seedCorpus(LARGER);
      return sumOf(await fetchEventTypeBuckets(ctx, WINDOW_START, WINDOW_END));
    });

    expect(scoped).toBe(15);
  });
});

describeIfDb("insights event read-path budgets (ISS-9627)", () => {
  it("returns one row per event TYPE, not one per event", async () => {
    const small = await withCorpus(SMALL, (ctx) =>
      observeStatements(() =>
        fetchEventTypeBuckets(ctx, WINDOW_START, WINDOW_END)
      )
    );
    const larger = await withCorpus(LARGER, (ctx) =>
      observeStatements(() =>
        fetchEventTypeBuckets(ctx, WINDOW_START, WINDOW_END)
      )
    );

    expect(eventRowCounts(small.statements)).toEqual([3]);
    expect(eventRowCounts(larger.statements)).toEqual([3]);
    expect(sumOf(larger.result)).toBe(120);
    expect(sumOf(small.result)).toBe(15);
  });

  it("reads the window's events once for the Events KPI and the by-type ring", async () => {
    const observed = await withCorpus(SMALL, (ctx) =>
      observeStatements(() =>
        insightsService.getUtilization(ctx, InsightsPeriod.All, UTILIZATION_NOW)
      )
    );

    expect(matching(observed.statements, EVENTS_TABLE_PATTERN)).toHaveLength(2);
    expect(
      observed.result.kpis.find((kpi) => kpi.key === "events")?.value
    ).toBe(18);
    expect(sumOf(observed.result.charts.eventsByType ?? [])).toBe(18);
  });

  it("returns one row per occupied DAY, not one per event", async () => {
    const small = await withCorpus(SMALL, (ctx) =>
      observeStatements(() =>
        fetchEventVolume(ctx, WINDOW_START, WINDOW_END, "UTC")
      )
    );
    const larger = await withCorpus(LARGER, (ctx) =>
      observeStatements(() =>
        fetchEventVolume(ctx, WINDOW_START, WINDOW_END, "UTC")
      )
    );

    expect(eventRowCounts(small.statements)).toEqual([5]);
    expect(eventRowCounts(larger.statements)).toEqual([20]);
    expect(larger.result.points).toHaveLength(WINDOW_DAYS);
    expect(larger.result.points[0].values.events).toBe(LARGER.sessions);
  });
});

function eventRowCounts(statements: readonly ObservedStatement[]): number[] {
  return matching(statements, EVENTS_TABLE_PATTERN).map(
    (statement) => statement.rows
  );
}

function sumOf(buckets: readonly { value: number }[]): number {
  return buckets.reduce((total, bucket) => total + bucket.value, 0);
}

function toolNameFor(n: number): string | null {
  if (n % EVENT_TYPES.length !== 0) {
    return null;
  }
  return TOOL_NAMES[Math.floor(n / EVENT_TYPES.length) % TOOL_NAMES.length];
}

function labelled(buckets: { label: string }[]): string[] {
  return buckets.map((bucket) => bucket.label).sort();
}

function countsByLabel(
  buckets: { label: string; value: number }[]
): Record<string, number> {
  return Object.fromEntries(
    buckets.map((bucket) => [bucket.label, bucket.value])
  );
}

function withCorpus<T>(
  corpus: Corpus,
  read: (ctx: InsightsScopeContext) => Promise<T>
): Promise<T> {
  return autoRollbackTransaction(async () => {
    const ctx = await seedCorpus(corpus);
    return await read(ctx);
  });
}

async function seedCorpus(corpus: Corpus): Promise<InsightsScopeContext> {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);

  await withDb(async (db) => {
    const computeTarget = await db.computeTarget.create({
      data: {
        organizationId,
        userId: user.id,
        machineName: `events-perf-${organizationId}`,
        platform: "darwin",
      },
      select: { id: true },
    });

    for (let s = 0; s < corpus.sessions; s++) {
      const artifact = await db.artifact.create({
        data: {
          organizationId,
          type: ArtifactType.SESSION,
          name: `events-perf-session-${s}`,
          status: SESSION_STATUS.INACTIVE,
        },
        select: { id: true },
      });
      await db.sessionDetail.create({
        data: {
          organizationId,
          artifactId: artifact.id,
          computeTargetId: computeTarget.id,
          externalSessionId: `events-perf-ext-${artifact.id}`,
          harness: "claude",
          sessionStartedAt: WINDOW_START,
          sessionUpdatedAt: WINDOW_START,
          lastActivityAt: WINDOW_START,
        },
        select: { artifactId: true },
      });
      await db.agentSessionEvent.createMany({
        data: [
          ...Array.from({ length: corpus.eventsPerSession }, (_unused, n) => ({
            agentSessionId: artifact.id,
            externalEventId: `${artifact.id}-${n}`,
            eventType: EVENT_TYPES[n % EVENT_TYPES.length],
            toolName: toolNameFor(n),
            eventCreatedAt: new Date(
              WINDOW_START.getTime() + (n % WINDOW_DAYS) * 86_400_000
            ),
          })),
          {
            agentSessionId: artifact.id,
            externalEventId: `${artifact.id}-outside`,
            eventType: EVENT_TYPES[0],
            toolName: TOOL_NAMES[0],
            eventCreatedAt: OUT_OF_WINDOW,
          },
        ],
      });
    }
  });

  return { organizationId, userId: user.id, scope: InsightsScope.Org };
}

const UTILIZATION_NOW = new Date("2026-06-30T12:00:00.000Z");
