import { InsightsScope } from "@repo/api/src/types/insights";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ArtifactType, Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { analyzeOnSeedingConnection } from "@/__tests__/utils/fixture-db";
import {
  type InsightsScopeContext,
  sessionScopeSql,
} from "@/app/insights/service/scope";
import { fetchModelUsageRows } from "@/app/insights/service/token-queries";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const WINDOW_START = new Date("2026-06-01T00:00:00.000Z");
const WINDOW_END = new Date("2026-06-30T00:00:00.000Z");
const SESSION_DAYS = [
  new Date("2026-06-03T12:00:00.000Z"),
  new Date("2026-06-01T12:00:00.000Z"),
  new Date("2026-06-02T12:00:00.000Z"),
];
const OUT_OF_WINDOW = new Date("2026-01-15T12:00:00.000Z");

const MODELS = [
  "gpt-5.5",
  "gpt-5.4",
  "claude-sonnet-4-6",
  "claude-opus-4-8",
  "claude-opus-4-6",
  "claude-haiku-4-5",
  "claude-fable-5",
  "amazon-nova-2",
];

const MODELS_ASCENDING = [...MODELS].sort();
const DAYS_ASCENDING = ["2026-06-01", "2026-06-02", "2026-06-03"];
const EXPECTED_GROUPS = SESSION_DAYS.length * MODELS.length;

function costFor(dayIndex: number, modelIndex: number): number {
  return (dayIndex + 1) * 100 + modelIndex + 1;
}

function tokensFor(dayIndex: number, modelIndex: number): number {
  return costFor(dayIndex, modelIndex) * 1000;
}

describeIfDb("fetchModelUsageRows ordering (ISS-8052)", () => {
  it("emits grouped rows OUT of order without an ORDER BY, so this file can fail", async () => {
    const unordered = await withCorpus((ctx) =>
      withDb((db) =>
        db.$queryRaw<
          { day: string; model: string; cost: number; tokens: number }[]
        >(
          Prisma.sql`
            SELECT
              to_char(
                date_trunc(
                  'day',
                  (s.session_started_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
                ),
                'YYYY-MM-DD'
              ) AS day,
              tu.model AS model,
              SUM(tu.estimated_cost)::float8 AS cost,
              SUM(
                tu.input_tokens + tu.output_tokens
                + tu.cache_read_tokens + tu.cache_write_tokens
              )::float8 AS tokens
            FROM agent_session_token_usage tu
            JOIN session_detail s ON s.artifact_id = tu.agent_session_id
            JOIN artifacts a ON a.id = s.artifact_id
            WHERE s.session_started_at >= ${WINDOW_START}
              AND s.session_started_at <= ${WINDOW_END}
              AND (${sessionScopeSql(ctx)})
            GROUP BY day, tu.model
          `
        )
      )
    );

    expect(unordered).toHaveLength(EXPECTED_GROUPS);
    expect(
      unordered.map((row) => [row.day, row.model]),
      "an unordered GROUP BY came back already sorted on this database, so removing the production ORDER BY would be invisible and every ordering case in this file has stopped being able to fail — the seed's pinHashAggregate() is what is supposed to prevent this, so check that enable_sort/enable_incremental_sort still exist and still reach the query's connection before trusting a green run here"
    ).not.toEqual(expectedPairs());
  });

  it("emits (day, model) groups in ascending order", async () => {
    const { rows } = await withCorpus((ctx) =>
      fetchModelUsageRows(ctx, WINDOW_START, WINDOW_END)
    );

    expect(rows.map((row) => [row.day, row.model])).toEqual(expectedPairs());
  });

  it("emits the same order on repeated calls", async () => {
    const orders = await withCorpus(async (ctx) => {
      const collected: string[][] = [];
      for (let call = 0; call < 3; call++) {
        const { rows } = await fetchModelUsageRows(
          ctx,
          WINDOW_START,
          WINDOW_END
        );
        collected.push(rows.map((row) => `${row.day}|${row.model}`));
      }
      return collected;
    });

    expect(orders[1]).toEqual(orders[0]);
    expect(orders[2]).toEqual(orders[0]);
    expect(orders[0]).toHaveLength(EXPECTED_GROUPS);
  });

  it("still aggregates the right per-(day, model) values", async () => {
    const { rows } = await withCorpus((ctx) =>
      fetchModelUsageRows(ctx, WINDOW_START, WINDOW_END)
    );

    expect(byPair(rows)).toEqual(expectedValues());
  });

  it("orders the timezone-bucketed groups too", async () => {
    const { rows, bucketZone } = await withCorpus((ctx) =>
      fetchModelUsageRows(
        { ...ctx, timeZone: "America/Chicago" },
        WINDOW_START,
        WINDOW_END,
        "America/Chicago"
      )
    );

    expect(bucketZone).toBe("America/Chicago");
    expect(rows.map((row) => [row.day, row.model])).toEqual(expectedPairs());
  });

  it("excludes another organization's token usage", async () => {
    const scoped = await autoRollbackTransaction(async () => {
      const ctx = await seedCorpus();
      await seedCorpus();
      return await fetchModelUsageRows(ctx, WINDOW_START, WINDOW_END);
    });

    expect(scoped.rows).toHaveLength(EXPECTED_GROUPS);
    expect(byPair(scoped.rows)).toEqual(expectedValues());
  });
});

function expectedPairs(): string[][] {
  return DAYS_ASCENDING.flatMap((day) =>
    MODELS_ASCENDING.map((model) => [day, model])
  );
}

function expectedValues(): Record<string, { cost: number; tokens: number }> {
  const expected: Record<string, { cost: number; tokens: number }> = {};
  SESSION_DAYS.forEach((day, dayIndex) => {
    MODELS.forEach((model, modelIndex) => {
      expected[`${day.toISOString().slice(0, 10)}|${model}`] = {
        cost: costFor(dayIndex, modelIndex),
        tokens: tokensFor(dayIndex, modelIndex) * 4,
      };
    });
  });
  return expected;
}

function byPair(
  rows: { day: string; model: string; cost: number; tokens: number }[]
): Record<string, { cost: number; tokens: number }> {
  return Object.fromEntries(
    rows.map((row) => [
      `${row.day}|${row.model}`,
      { cost: row.cost, tokens: row.tokens },
    ])
  );
}

function withCorpus<T>(
  read: (ctx: InsightsScopeContext) => Promise<T>
): Promise<T> {
  return autoRollbackTransaction(async () => {
    const ctx = await seedCorpus();
    return await read(ctx);
  });
}

async function seedCorpus(): Promise<InsightsScopeContext> {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);

  await withDb(async (db) => {
    const computeTarget = await db.computeTarget.create({
      data: {
        organizationId,
        userId: user.id,
        machineName: `token-order-${organizationId}`,
        platform: "darwin",
      },
      select: { id: true },
    });

    const createSession = async (startedAt: Date, label: string) => {
      const artifact = await db.artifact.create({
        data: {
          organizationId,
          type: ArtifactType.SESSION,
          name: `token-order-session-${label}`,
          status: SESSION_STATUS.INACTIVE,
        },
        select: { id: true },
      });
      await db.sessionDetail.create({
        data: {
          organizationId,
          artifactId: artifact.id,
          computeTargetId: computeTarget.id,
          externalSessionId: `token-order-ext-${artifact.id}`,
          harness: "claude",
          sessionStartedAt: startedAt,
          sessionUpdatedAt: startedAt,
          lastActivityAt: startedAt,
        },
        select: { artifactId: true },
      });
      return artifact.id;
    };

    for (const [dayIndex, startedAt] of SESSION_DAYS.entries()) {
      const agentSessionId = await createSession(startedAt, `${dayIndex}`);
      await db.agentSessionTokenUsage.createMany({
        data: MODELS.map((model, modelIndex) => ({
          agentSessionId,
          model,
          inputTokens: BigInt(tokensFor(dayIndex, modelIndex)),
          outputTokens: BigInt(tokensFor(dayIndex, modelIndex)),
          cacheReadTokens: BigInt(tokensFor(dayIndex, modelIndex)),
          cacheWriteTokens: BigInt(tokensFor(dayIndex, modelIndex)),
          estimatedCost: costFor(dayIndex, modelIndex),
        })),
      });
    }

    const outsideId = await createSession(OUT_OF_WINDOW, "outside");
    await db.agentSessionTokenUsage.createMany({
      data: MODELS.map((model, modelIndex) => ({
        agentSessionId: outsideId,
        model,
        inputTokens: BigInt(tokensFor(0, modelIndex)),
        estimatedCost: costFor(0, modelIndex),
      })),
    });
  });

  await withDb((db) =>
    analyzeOnSeedingConnection(db, SEEDED_TABLES, "the ISS-8052 token corpus")
  );
  await pinHashAggregate();

  return { organizationId, userId: user.id, scope: InsightsScope.Org };
}

const SEEDED_TABLES = [
  "agent_session_token_usage",
  "session_detail",
  "artifacts",
] as const;

async function pinHashAggregate(): Promise<void> {
  const [applied] = await withDb(async (db) => {
    await db.$executeRawUnsafe("SET LOCAL enable_sort = off");
    await db.$executeRawUnsafe("SET LOCAL enable_incremental_sort = off");
    return await db.$queryRaw<{ sort: string; incremental: string }[]>(
      Prisma.sql`
        SELECT current_setting('enable_sort') AS sort,
               current_setting('enable_incremental_sort') AS incremental
      `
    );
  });

  if (applied?.sort !== "off" || applied?.incremental !== "off") {
    throw new Error(
      `planner isolation did not take effect (enable_sort=${applied?.sort}, enable_incremental_sort=${applied?.incremental}) — the ordering cases in this file cannot fail without it, so they would report a guarantee they are no longer testing`
    );
  }
}
