import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type DeliveryInsightsResponse,
  InsightsSection,
} from "@closedloop-ai/loops-api/insights";
import { test } from "vitest";
import {
  Harness,
  type NormalizedSession,
} from "../src/main/collectors/types.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { projectTokenAnalyticsByModelRows } from "./fixtures/analytics-golden.js";
import { reconcileAuthorityDeliveryFreeze } from "./golden/golden-layer4-authority-support.js";
import { makeSession as baseSession } from "./normalized-session-test-utils.js";

process.env.TZ = "UTC";

const NOW = "2026-06-20T12:00:00.000Z";

type SessionOverrides = Partial<NormalizedSession> & { sessionId: string };

function makeSession(overrides: SessionOverrides): NormalizedSession {
  return baseSession({
    name: overrides.sessionId,
    cwd: "/workspace/closedloop-electron",
    model: "gpt-5",
    version: "1.0.0",
    slug: overrides.sessionId,
    gitBranch: "main",
    startedAt: "2026-06-18T10:00:00.000Z",
    endedAt: "2026-06-18T10:05:00.000Z",
    userMessages: 1,
    assistantMessages: 1,
    tokensByModel: {
      "gpt-5": { input: 100, output: 40, cacheRead: 0, cacheWrite: 0 },
    },
    messageTimestamps: ["2026-06-18T10:00:30.000Z"],
    entrypoint: "codex",
    artifacts: {
      prs: [],
      issues: [],
      repo: "closedloop-ai/closedloop-electron",
    },
    ...overrides,
  });
}

const SEED: Array<{ session: NormalizedSession; harness: Harness }> = [
  {
    harness: Harness.Claude,
    session: makeSession({
      sessionId: "g-claude-steered",
      model: "claude-sonnet-4-5",
      startedAt: "2026-06-16T09:00:00.000Z",
      endedAt: "2026-06-16T09:30:00.000Z",
      userMessages: 4,
      assistantMessages: 5,
      tokensByModel: {
        "claude-sonnet-4-5": {
          input: 1200,
          output: 800,
          cacheRead: 300,
          cacheWrite: 100,
        },
      },
      messageTimestamps: [
        "2026-06-16T09:01:00.000Z",
        "2026-06-16T09:10:00.000Z",
        "2026-06-16T09:20:00.000Z",
        "2026-06-16T09:25:00.000Z",
      ],
      tokenSeries: parentRoundTripsAt(
        "claude-sonnet-4-5",
        { input: 1200, output: 800, cacheRead: 300, cacheWrite: 100 },
        "2026-06-16T09:02:00.000Z",
        "2026-06-16T09:12:00.000Z",
        "2026-06-16T09:21:00.000Z",
        "2026-06-16T09:26:00.000Z",
        "2026-06-16T09:29:00.000Z"
      ),
      messages: [
        { role: "human", timestamp: "2026-06-16T09:01:00.000Z", text: "q1" },
        {
          role: "assistant",
          timestamp: "2026-06-16T09:02:00.000Z",
          text: "a1",
        },
        { role: "human", timestamp: "2026-06-16T09:10:00.000Z", text: "q2" },
        {
          role: "assistant",
          timestamp: "2026-06-16T09:12:00.000Z",
          text: "a2",
        },
        { role: "human", timestamp: "2026-06-16T09:20:00.000Z", text: "q3" },
        {
          role: "assistant",
          timestamp: "2026-06-16T09:21:00.000Z",
          text: "a3",
        },
        { role: "human", timestamp: "2026-06-16T09:25:00.000Z", text: "q4" },
        {
          role: "assistant",
          timestamp: "2026-06-16T09:26:00.000Z",
          text: "a4",
        },
        {
          role: "assistant",
          timestamp: "2026-06-16T09:29:00.000Z",
          text: "a5",
        },
      ],
      toolUses: [
        { name: "Read", timestamp: "2026-06-16T09:02:00.000Z", input: {} },
        { name: "Edit", timestamp: "2026-06-16T09:12:00.000Z", input: {} },
      ],
    }),
  },
  {
    harness: Harness.Codex,
    session: makeSession({
      sessionId: "g-codex-headless",
      model: "gpt-5",
      startedAt: "2026-06-17T14:00:00.000Z",
      endedAt: "2026-06-17T14:08:00.000Z",
      userMessages: 1,
      assistantMessages: 3,
      tokensByModel: {
        "gpt-5": { input: 500, output: 300, cacheRead: 0, cacheWrite: 0 },
      },
      messageTimestamps: ["2026-06-17T14:00:30.000Z"],
      messages: [
        { role: "human", timestamp: "2026-06-17T14:00:30.000Z", text: "go" },
        {
          role: "assistant",
          timestamp: "2026-06-17T14:02:00.000Z",
          text: "a1",
        },
        {
          role: "assistant",
          timestamp: "2026-06-17T14:05:00.000Z",
          text: "a2",
        },
        {
          role: "assistant",
          timestamp: "2026-06-17T14:07:00.000Z",
          text: "a3",
        },
      ],
      toolUses: [
        { name: "Bash", timestamp: "2026-06-17T14:01:00.000Z", input: {} },
      ],
      tokenSeries: parentRoundTripsAt(
        "gpt-5",
        { input: 500, output: 300, cacheRead: 0, cacheWrite: 0 },
        "2026-06-17T14:02:00.000Z",
        "2026-06-17T14:05:00.000Z",
        "2026-06-17T14:07:00.000Z"
      ),
      artifacts: {
        prs: [{ number: "275", repo: "closedloop-ai/closedloop-electron" }],
        issues: [],
        repo: "closedloop-ai/closedloop-electron",
      },
    }),
  },
  {
    harness: Harness.OpenCode,
    session: makeSession({
      sessionId: "g-opencode-steered",
      model: "claude-sonnet-4-5",
      startedAt: "2026-06-18T22:00:00.000Z",
      endedAt: "2026-06-18T22:45:00.000Z",
      userMessages: 6,
      assistantMessages: 7,
      tokensByModel: {
        "claude-sonnet-4-5": {
          input: 2000,
          output: 1500,
          cacheRead: 800,
          cacheWrite: 200,
        },
      },
      messageTimestamps: [
        "2026-06-18T22:05:00.000Z",
        "2026-06-18T22:15:00.000Z",
        "2026-06-18T22:25:00.000Z",
      ],
      messages: [
        { role: "human", timestamp: "2026-06-18T22:05:00.000Z", text: "q1" },
        {
          role: "assistant",
          timestamp: "2026-06-18T22:06:00.000Z",
          text: "a1",
        },
        { role: "human", timestamp: "2026-06-18T22:15:00.000Z", text: "q2" },
        {
          role: "assistant",
          timestamp: "2026-06-18T22:16:00.000Z",
          text: "a2",
        },
        { role: "human", timestamp: "2026-06-18T22:25:00.000Z", text: "q3" },
        {
          role: "assistant",
          timestamp: "2026-06-18T22:26:00.000Z",
          text: "a3",
        },
        { role: "human", timestamp: "2026-06-18T22:30:00.000Z", text: "q4" },
        {
          role: "assistant",
          timestamp: "2026-06-18T22:31:00.000Z",
          text: "a4",
        },
        { role: "human", timestamp: "2026-06-18T22:35:00.000Z", text: "q5" },
        {
          role: "assistant",
          timestamp: "2026-06-18T22:36:00.000Z",
          text: "a5",
        },
        { role: "human", timestamp: "2026-06-18T22:40:00.000Z", text: "q6" },
        {
          role: "assistant",
          timestamp: "2026-06-18T22:41:00.000Z",
          text: "a6",
        },
        {
          role: "assistant",
          timestamp: "2026-06-18T22:44:00.000Z",
          text: "a7",
        },
      ],
      toolUses: [
        { name: "Read", timestamp: "2026-06-18T22:06:00.000Z", input: {} },
      ],
      tokenSeries: parentRoundTripsAt(
        "claude-sonnet-4-5",
        { input: 2000, output: 1500, cacheRead: 800, cacheWrite: 200 },
        "2026-06-18T22:06:00.000Z",
        "2026-06-18T22:16:00.000Z",
        "2026-06-18T22:26:00.000Z",
        "2026-06-18T22:31:00.000Z",
        "2026-06-18T22:36:00.000Z",
        "2026-06-18T22:41:00.000Z",
        "2026-06-18T22:44:00.000Z"
      ),
    }),
  },
];

async function captureAnalytics() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "sqlite-golden-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
  try {
    for (const { session, harness } of SEED) {
      const result = await db.importer.importSession(session, harness);
      if (result.skipped) {
        throw new Error(
          `seed import unexpectedly skipped: ${session.sessionId}`
        );
      }
    }
    const insightsNow = new Date(NOW);
    const [delivery, utilization, agents, tokenAnalytics] = await Promise.all([
      db.dashboard.getInsights(
        InsightsSection.Delivery,
        "90",
        insightsNow
      ) as Promise<DeliveryInsightsResponse>,
      db.dashboard.getInsights(InsightsSection.Utilization, "90", insightsNow),
      db.dashboard.getInsights(InsightsSection.Agents, "90", insightsNow),
      db.dashboard.getTokenAnalytics(insightsNow),
    ]);
    return { delivery, utilization, agents, tokenAnalytics };
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}

test("SQLite-conversion golden: dialect-sensitive analytics are stable", async () => {
  const out = await captureAnalytics();

  if (process.env.DUMP_GOLDEN) {
    process.stderr.write(`GOLDEN_DUMP=${JSON.stringify(out)}\n`);
  }

  const goldenPath = fileURLToPath(
    new URL("./fixtures/sqlite-golden.json", import.meta.url)
  );
  const golden = JSON.parse(await readFile(goldenPath, "utf8"));
  assert.deepEqual(
    projectTokenAnalyticsByModelRows([
      { ...golden.tokenAnalytics.byModel[0], ignored: true },
    ]),
    [golden.tokenAnalytics.byModel[0]]
  );
  const authorityReconciliation = reconcileAuthorityDeliveryFreeze(
    out.delivery,
    golden.delivery
  );
  assert.deepEqual(
    { ...out, delivery: authorityReconciliation.projectedActual },
    golden
  );
});

function parentRoundTripsAt(
  model: string,
  totals: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
  },
  ...timestamps: string[]
): NonNullable<SessionOverrides["tokenSeries"]> {
  const share = (total: number, index: number): number => {
    const base = Math.floor(total / timestamps.length);
    return index === 0 ? base + (total % timestamps.length) : base;
  };
  return timestamps.map((timestamp, index) => ({
    timestamp,
    model,
    input: share(totals.input, index),
    output: share(totals.output, index),
    cacheRead: share(totals.cacheRead, index),
    cacheWrite: share(totals.cacheWrite, index),
  }));
}
