import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import type {
  AgentsInsightsResponse,
  DeliveryInsightsResponse,
  UtilizationInsightsResponse,
} from "@closedloop-ai/loops-api/insights";
import {
  InsightsPeriod,
  InsightsSection,
  KpiDeltaBasis,
} from "@closedloop-ai/loops-api/insights";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
} from "@repo/api/src/types/session-artifact-link";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { afterAll, test } from "vitest";
import { computeLocalInsights } from "../src/main/database/local-insights.js";
import type { CapturedStatement } from "../src/main/database/prisma-statement-observers.js";
import { openInsightsDb } from "./local-insights-test-helpers.js";

const ORIGINAL_TZ = process.env.TZ;
process.env.TZ = "America/Chicago";

afterAll(() => {
  if (ORIGINAL_TZ === undefined) {
    Reflect.deleteProperty(process.env, "TZ");
    return;
  }
  process.env.TZ = ORIGINAL_TZ;
});

const NOW = new Date("2026-06-22T00:00:00.000Z");
const IN_WINDOW = "2026-06-20T10:00:00.000Z";
const OUT_OF_WINDOW = "2025-01-05T10:00:00.000Z";
const WINDOW_LOWER_BOUND = "2026-05-24T00:00:00.000Z";

const IN_SESSION = "fusion-in";
const OUT_SESSION = "fusion-out";
const REPO = "org/repo";

const TOOL_USAGE_LIMIT = 20;
const EVENTS_BY_TYPE_LIMIT = 12;

const EVENTS_TABLE = "FROM events";
const ARTIFACTS_TABLE = "FROM artifacts";

type Db = Awaited<ReturnType<typeof openInsightsDb>>["db"];

async function seedSession(
  db: Db,
  id: string,
  startedAt: string
): Promise<void> {
  await db.query(
    "INSERT INTO sessions (id, status, started_at, ended_at, last_activity_at) VALUES ($1, $2, $3, $3, $3)",
    [id, SESSION_STATUS.INACTIVE, startedAt]
  );
  await db.query(
    `INSERT INTO session_analytics (session_id, started_at, is_human, est_cost)
     VALUES ($1, $2, 0, 0)`,
    [id, startedAt]
  );
}

async function seedEvent(
  db: Db,
  id: string,
  sessionId: string,
  eventType: string,
  toolName: string | null,
  createdAt: string
): Promise<void> {
  await db.query(
    `INSERT INTO events (id, session_id, event_type, tool_name, created_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [id, sessionId, eventType, toolName, createdAt]
  );
}

const TOOL_COUNT = 22;
const TOOL_RUN_BASE = 40;
const toolRuns = (index: number) => TOOL_RUN_BASE - index;
const toolName = (index: number) => `tool-${String(index).padStart(2, "0")}`;

const EVENT_TYPE_COUNT = 14;
const EVENT_TYPE_BASE = 30;
const EMPTY_EVENT_TYPE_INDEX = EVENT_TYPE_COUNT - 1;
const eventTypeRuns = (index: number) => EVENT_TYPE_BASE - index;
const eventTypeName = (index: number) =>
  index === EMPTY_EVENT_TYPE_INDEX
    ? ""
    : `type-${String(index).padStart(2, "0")}`;

type SeededPr = {
  id: string;
  observedAt: string;
  links: readonly (readonly [string, string])[];
};

async function seedPr(db: Db, pr: SeededPr, index: number): Promise<void> {
  await db.query(
    `INSERT INTO artifacts
       (id, identity_key, kind, repo_full_name, pr_number, observed_at,
        created_at, last_seen_at)
     VALUES ($1, $2, 'pull_request', $3, $4, $5, $5, $5)`,
    [pr.id, `pr:${REPO}:${index}`, REPO, index, pr.observedAt]
  );
  for (const [relation, method] of pr.links) {
    await db.query(
      `INSERT INTO session_artifact_links
         (id, session_id, artifact_id, relation, method, evidence,
          extractor_version, observed_at, created_at)
       VALUES ($1, $2, $3, $4, $5, '{}', 1, $6, $6)`,
      [
        `sal:${pr.id}:${relation}`,
        IN_SESSION,
        pr.id,
        relation,
        method,
        pr.observedAt,
      ]
    );
  }
}

const AUTHORED_LINK = [
  ArtifactRefRelation.Created,
  ArtifactRefMethod.PrCreateOutput,
] as const;

const CURRENT_PRS: readonly SeededPr[] = [
  {
    id: "cur-a",
    observedAt: IN_WINDOW,
    links: [AUTHORED_LINK],
  },
  {
    id: "cur-b",
    observedAt: IN_WINDOW,
    links: [AUTHORED_LINK],
  },
  {
    id: "cur-c",
    observedAt: IN_WINDOW,
    links: [AUTHORED_LINK],
  },
  {
    id: "cur-d",
    observedAt: IN_WINDOW,
    links: [],
  },
  {
    id: "cur-boundary",
    observedAt: WINDOW_LOWER_BOUND,
    links: [AUTHORED_LINK],
  },
];

const EXPECTED_CURRENT_CAPTURED = CURRENT_PRS.length;
function kpiValue(
  response: { kpis: readonly { key: string; value: number | null }[] },
  key: string
): number | null | undefined {
  return response.kpis.find((entry) => entry.key === key)?.value;
}

function countPassesOver(
  statements: readonly CapturedStatement[],
  table: string
): number {
  return statements.filter((statement) => statement.sql.includes(table)).length;
}

test("ISS-6824: Agents 'Tool runs' totals every tool group, not the 20 the breakdown keeps", async () => {
  const captured: CapturedStatement[] = [];
  const { dir, db, prisma } = await openInsightsDb(
    "local-insights-fusion-tools-",
    (statement) => captured.push(statement)
  );
  try {
    await seedSession(db, IN_SESSION, IN_WINDOW);
    await seedSession(db, OUT_SESSION, OUT_OF_WINDOW);
    let eventId = 0;
    for (let tool = 0; tool < TOOL_COUNT; tool++) {
      for (let run = 0; run < toolRuns(tool); run++) {
        await seedEvent(
          db,
          `ev-${eventId++}`,
          IN_SESSION,
          "PreToolUse",
          toolName(tool),
          IN_WINDOW
        );
      }
    }
    for (let i = 0; i < 5; i++) {
      await seedEvent(
        db,
        `ev-${eventId++}`,
        IN_SESSION,
        "Stop",
        i % 2 === 0 ? null : "",
        IN_WINDOW
      );
    }
    for (let i = 0; i < 9; i++) {
      await seedEvent(
        db,
        `ev-${eventId++}`,
        OUT_SESSION,
        "PreToolUse",
        toolName(0),
        OUT_OF_WINDOW
      );
    }

    captured.length = 0;
    const agents: AgentsInsightsResponse = await computeLocalInsights(
      prisma,
      InsightsSection.Agents,
      InsightsPeriod.Month,
      NOW
    );

    const expectedTotal = Array.from({ length: TOOL_COUNT }, (_, i) =>
      toolRuns(i)
    ).reduce((sum, runs) => sum + runs, 0);
    const displayed = agents.charts.toolUsage ?? [];
    const displayedTotal = displayed.reduce((sum, row) => sum + row.value, 0);
    const omittedTail = Array.from(
      { length: TOOL_COUNT - TOOL_USAGE_LIMIT },
      (_, i) => toolRuns(TOOL_USAGE_LIMIT + i)
    ).reduce((sum, runs) => sum + runs, 0);

    assert.equal(displayed.length, TOOL_USAGE_LIMIT);
    assert.equal(kpiValue(agents, "tool-runs"), expectedTotal);
    assert.equal(expectedTotal - displayedTotal, omittedTail);
    assert.deepEqual(
      [displayed[0]?.key, displayed[0]?.value],
      [toolName(0), toolRuns(0)]
    );

    assert.equal(countPassesOver(captured, EVENTS_TABLE), 2);
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-6824: Agents 'Tool runs' reads 0, not a throw, when the breakdown returns no rows", async () => {
  const { dir, db, prisma } = await openInsightsDb(
    "local-insights-fusion-tools-empty-"
  );
  try {
    await seedSession(db, IN_SESSION, IN_WINDOW);
    await seedEvent(db, "ev-null", IN_SESSION, "Stop", null, IN_WINDOW);
    await seedEvent(db, "ev-blank", IN_SESSION, "Stop", "", IN_WINDOW);

    const agents: AgentsInsightsResponse = await computeLocalInsights(
      prisma,
      InsightsSection.Agents,
      InsightsPeriod.Month,
      NOW
    );
    assert.deepEqual(agents.charts.toolUsage, []);
    assert.equal(kpiValue(agents, "tool-runs"), 0);
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-6824: Utilization 'Events' totals every event-type group, including the empty-string one the limit drops", async () => {
  const captured: CapturedStatement[] = [];
  const { dir, db, prisma } = await openInsightsDb(
    "local-insights-fusion-events-",
    (statement) => captured.push(statement)
  );
  try {
    await seedSession(db, IN_SESSION, IN_WINDOW);
    await seedSession(db, OUT_SESSION, OUT_OF_WINDOW);
    let eventId = 0;
    for (let type = 0; type < EVENT_TYPE_COUNT; type++) {
      for (let run = 0; run < eventTypeRuns(type); run++) {
        await seedEvent(
          db,
          `ev-${eventId++}`,
          IN_SESSION,
          eventTypeName(type),
          null,
          IN_WINDOW
        );
      }
    }
    for (let i = 0; i < 11; i++) {
      await seedEvent(
        db,
        `ev-${eventId++}`,
        OUT_SESSION,
        "Stop",
        null,
        OUT_OF_WINDOW
      );
    }

    captured.length = 0;
    const utilization: UtilizationInsightsResponse = await computeLocalInsights(
      prisma,
      InsightsSection.Utilization,
      InsightsPeriod.Month,
      NOW
    );

    const expectedTotal = Array.from({ length: EVENT_TYPE_COUNT }, (_, i) =>
      eventTypeRuns(i)
    ).reduce((sum, runs) => sum + runs, 0);
    const displayed = utilization.charts.eventsByType ?? [];
    const displayedTotal = displayed.reduce((sum, row) => sum + row.value, 0);

    assert.equal(displayed.length, EVENTS_BY_TYPE_LIMIT);
    assert.equal(kpiValue(utilization, "events"), expectedTotal);
    assert.ok(expectedTotal - displayedTotal > 0);
    assert.ok(
      !displayed.some(
        (row) => row.key === eventTypeName(EMPTY_EVENT_TYPE_INDEX)
      )
    );
    assert.ok(
      expectedTotal - displayedTotal >= eventTypeRuns(EMPTY_EVENT_TYPE_INDEX)
    );
    assert.equal(kpiValue(utilization, "sessions"), 1);

    assert.equal(countPassesOver(captured, EVENTS_TABLE), 2);
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-6824: Utilization 'Events' reads 0, not a throw, when the breakdown returns no rows", async () => {
  const { dir, db, prisma } = await openInsightsDb(
    "local-insights-fusion-events-empty-"
  );
  try {
    await seedSession(db, IN_SESSION, IN_WINDOW);

    const utilization: UtilizationInsightsResponse = await computeLocalInsights(
      prisma,
      InsightsSection.Utilization,
      InsightsPeriod.Month,
      NOW
    );
    assert.deepEqual(utilization.charts.eventsByType, []);
    assert.equal(kpiValue(utilization, "events"), 0);
    assert.equal(kpiValue(utilization, "sessions"), 1);
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-12902: Delivery 'Captured PRs' is unknown and no prior-window count is scanned", async () => {
  const captured: CapturedStatement[] = [];
  const { dir, db, prisma } = await openInsightsDb(
    "local-insights-fusion-prior-",
    (statement) => captured.push(statement)
  );
  try {
    await seedSession(db, IN_SESSION, IN_WINDOW);
    let index = 0;
    for (const pr of CURRENT_PRS) {
      await seedPr(db, pr, index++);
    }

    captured.length = 0;
    const delivery: DeliveryInsightsResponse = await computeLocalInsights(
      prisma,
      InsightsSection.Delivery,
      InsightsPeriod.Month,
      NOW
    );

    const capturedKpi = delivery.kpis.find((entry) => entry.key === "merged");
    assert.equal(capturedKpi?.value, null);
    assert.equal(capturedKpi?.deltaBasis, KpiDeltaBasis.NotComputed);
    assert.equal(
      delivery.kpis.find((entry) => entry.key === "capturedPrsScanned")?.value,
      EXPECTED_CURRENT_CAPTURED
    );

    assert.equal(countPassesOver(captured, ARTIFACTS_TABLE), 4);
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
