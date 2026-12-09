import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import {
  InsightsPeriod,
  InsightsSection,
} from "@closedloop-ai/loops-api/insights";
import { test } from "vitest";
import { computeLocalInsights } from "../src/main/database/local-insights.js";
import { openInsightsDb } from "./local-insights-test-helpers.js";

process.env.TZ = "UTC";

const NOW = new Date("2026-06-21T12:00:00.000Z");
const INSIDE = "2026-06-17T09:00:00.000Z";
const BEFORE = "2026-02-02T09:00:00.000Z";
const STRADDLER_LAST_ACTIVITY = "2026-06-18T09:00:00.000Z";
const SESSION_EPOCH = "1970-01-01T00:00:00.000Z";

test("ISS-10541: the Sessions KPI counts the straddling session", async () => {
  const { dir, db, prisma } = await openInsightsDb("local-insights-align-kpi-");
  try {
    await seedCorpus(db);

    const aligned = await computeLocalInsights(
      prisma,
      InsightsSection.Utilization,
      InsightsPeriod.Week,
      NOW
    );

    assert.equal(sessionsKpi(aligned), 2);
  } finally {
    await teardown(prisma, db, dir);
  }
});

test("ISS-10541: the Sessions day series moves with the KPI above it", async () => {
  const { dir, db, prisma } = await openInsightsDb("local-insights-align-day-");
  try {
    await seedCorpus(db);

    const aligned = await computeLocalInsights(
      prisma,
      InsightsSection.Utilization,
      InsightsPeriod.Week,
      NOW
    );

    assert.equal(sessionsOnDay(aligned, "2026-06-18"), 1);
    assert.equal(sessionsOnDay(aligned, "2026-06-17"), 1);
    assert.equal(sessionsOnDay(aligned, "2026-06-16"), 0);
  } finally {
    await teardown(prisma, db, dir);
  }
});

test("ISS-10541: the cost KPI prices the same cohort the session count covers", async () => {
  const { dir, db, prisma } = await openInsightsDb(
    "local-insights-align-cost-"
  );
  try {
    await seedCorpus(db);

    const aligned = await computeLocalInsights(
      prisma,
      InsightsSection.Delivery,
      InsightsPeriod.Week,
      NOW
    );

    assert.equal(costKpi(aligned), 14);
  } finally {
    await teardown(prisma, db, dir);
  }
});

test("ISS-10541: the all-time read counts a start-less row, because the Sessions list does", async () => {
  const { dir, db, prisma } = await openInsightsDb(
    "local-insights-align-null-aligned-"
  );
  try {
    await seedCorpus(db);
    await db.query(
      "INSERT INTO sessions (id, status, started_at, last_activity_at) VALUES ($1, $2, NULL, $3)",
      ["no-start", "completed", SESSION_EPOCH]
    );

    const allTime = await computeLocalInsights(
      prisma,
      InsightsSection.Utilization,
      InsightsPeriod.All,
      NOW
    );

    assert.equal(sessionsKpi(allTime), 4);
  } finally {
    await teardown(prisma, db, dir);
  }
});

test("ISS-10541: the Agents section keeps session start, as its cloud twin does", async () => {
  const { dir, db, prisma } = await openInsightsDb(
    "local-insights-align-agents-"
  );
  try {
    await seedCorpus(db);

    const aligned = await computeLocalInsights(
      prisma,
      InsightsSection.Agents,
      InsightsPeriod.Week,
      NOW
    );

    assert.equal(tokensKpi(aligned), 20);
  } finally {
    await teardown(prisma, db, dir);
  }
});

test("ISS-10541: the model series buckets on the same column its section windows on", async () => {
  const { dir, db, prisma } = await openInsightsDb(
    "local-insights-align-model-series-"
  );
  try {
    await seedCorpus(db);

    const aligned = await computeLocalInsights(
      prisma,
      InsightsSection.Agents,
      InsightsPeriod.Week,
      NOW
    );

    assert.equal(modelSpendOnDay(aligned, "2026-06-17"), 10);
    assert.equal(modelSpendOnDay(aligned, "2026-06-18"), 0);
  } finally {
    await teardown(prisma, db, dir);
  }
});

async function seedCorpus(
  db: Awaited<ReturnType<typeof openInsightsDb>>["db"]
) {
  const rows: [string, string, string, string, number][] = [
    ["inside", INSIDE, INSIDE, "claude-sonnet-4-5", 10],
    ["straddler", BEFORE, STRADDLER_LAST_ACTIVITY, "claude-sonnet-4-5", 4],
    ["outside", BEFORE, BEFORE, "claude-sonnet-4-5", 7],
  ];
  for (const [id, startedAt, lastActivityAt, model, cost] of rows) {
    await db.query(
      "INSERT INTO sessions (id, status, started_at, ended_at, last_activity_at) VALUES ($1, $2, $3, $4, $5)",
      [id, "completed", startedAt, lastActivityAt, lastActivityAt]
    );
    await db.query(
      `INSERT INTO token_usage
         (session_id, model, input_tokens, output_tokens,
          cache_read_tokens, cache_write_tokens, cost_usd_estimated)
       VALUES ($1, $2, 10, 10, 0, 0, $3)`,
      [id, model, cost]
    );
  }
}

async function teardown(
  prisma: Awaited<ReturnType<typeof openInsightsDb>>["prisma"],
  db: Awaited<ReturnType<typeof openInsightsDb>>["db"],
  dir: string
) {
  await prisma.disconnect();
  await db.close();
  await rm(dir, { recursive: true, force: true });
}

function sessionsKpi(response: { kpis: { key: string; value: unknown }[] }) {
  return response.kpis.find((stat) => stat.key === "sessions")?.value;
}

function costKpi(response: { kpis: { key: string; value: unknown }[] }) {
  return response.kpis.find((stat) => stat.key === "cost")?.value;
}

function tokensKpi(response: { kpis: { key: string; value: unknown }[] }) {
  return response.kpis.find((stat) => stat.key === "tokens")?.value;
}

function modelSpendOnDay(
  response: {
    charts: {
      modelUsageOverTime: {
        points: { date: string; values: Record<string, number | null> }[];
      };
    };
  },
  day: string
) {
  const point = response.charts.modelUsageOverTime.points.find(
    (candidate) => candidate.date === day
  );
  return Object.values(point?.values ?? {}).reduce<number>(
    (total, value) => total + (value ?? 0),
    0
  );
}

function sessionsOnDay(
  response: {
    charts: {
      eventActivity: {
        points: { date: string; values: Record<string, number | null> }[];
      };
    };
  },
  day: string
) {
  return response.charts.eventActivity.points.find(
    (point) => point.date === day
  )?.values.sessions;
}
