import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { InsightsSection } from "@closedloop-ai/loops-api/insights";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
} from "@repo/api/src/types/session-artifact-link";
import { test } from "vitest";
import { computeLocalInsights } from "../src/main/database/local-insights.js";
import { openInsightsDb } from "./local-insights-test-helpers.js";

process.env.TZ = "America/Chicago";

const NOW = new Date("2026-06-22T00:00:00.000Z");
const IN_WINDOW = "2026-06-20T10:00:00.000Z";

test("FEA-2923: Delivery Median PR size is `—` (non-finite), not 0, when no window PR is sized", async () => {
  const { dir, db, prisma } = await openInsightsDb(
    "local-insights-prsize-empty-"
  );
  try {
    await db.query(
      `INSERT INTO artifacts
         (id, identity_key, kind, repo_full_name, pr_number, created_at, last_seen_at)
       VALUES ($1, $2, 'pull_request', 'org/repo', $3, $4, $4)`,
      ["pr-unsized-only", "pr:org/repo:9", 9, IN_WINDOW]
    );

    const delivery = await computeLocalInsights(
      prisma,
      InsightsSection.Delivery,
      "90",
      NOW
    );
    const prSize = delivery.kpis.find((k) => k.key === "pr-size");
    assert.equal(prSize?.value, null);
    assert.equal(prSize?.deltaPct, null);
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-2868 (thread 1): full prior period with no sized PRs → PR-size and merged-LOC deltas suppressed (no bogus +100%)", async () => {
  const { dir, db, prisma } = await openInsightsDb(
    "local-insights-prsize-delta-"
  );
  try {
    const SENTINEL_DATE = "2025-12-01T00:00:00.000Z";
    await db.query(
      `INSERT INTO session_analytics (session_id, started_at, is_human, est_cost)
       VALUES ($1, $2, 0, 0)`,
      ["sentinel", SENTINEL_DATE]
    );

    const PRIOR_WINDOW = "2026-01-15T10:00:00.000Z";
    for (const [id, prNum, createdAt] of [
      ["cur-pr", 1, IN_WINDOW],
      ["prior-pr", 2, PRIOR_WINDOW],
    ] as [string, number, string][]) {
      await db.query(
        `INSERT INTO artifacts
           (id, identity_key, kind, repo_full_name, pr_number, created_at, last_seen_at)
         VALUES ($1, $2, 'pull_request', 'org/repo', $3, $4, $4)`,
        [id, `pr:delta/repo:${prNum}`, prNum, createdAt]
      );
    }

    const delivery = await computeLocalInsights(
      prisma,
      InsightsSection.Delivery,
      "90",
      NOW
    );
    const prSize = delivery.kpis.find((k) => k.key === "pr-size");
    assert.equal(prSize?.value, null);
    assert.equal(prSize?.deltaPct, null);
    const kloc = delivery.kpis.find((k) => k.key === "kloc");
    assert.equal(kloc?.value, null);
    assert.equal(kloc?.deltaPct, null);
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3217: merged-PR figures read as absent (merge-rate null, not 0) when PR state is not stored", async () => {
  const { dir, db, prisma } = await openInsightsDb(
    "local-insights-merge-rate-open-"
  );
  try {
    for (const [id, prNum] of [
      ["mr-open-1", 1],
      ["mr-open-2", 2],
      ["mr-open-3", 3],
    ] as [string, number][]) {
      await db.query(
        `INSERT INTO artifacts
           (id, identity_key, kind, repo_full_name, pr_number, created_at, last_seen_at)
         VALUES ($1, $2, 'pull_request', 'org/repo', $3, $4, $4)`,
        [id, `pr:mr-open:${prNum}`, prNum, IN_WINDOW]
      );
    }

    const delivery = await computeLocalInsights(
      prisma,
      InsightsSection.Delivery,
      "90",
      NOW
    );
    assert.equal(delivery.kpis.find((k) => k.key === "merged")?.value, null);
    assert.equal(
      delivery.kpis.find((k) => k.key === "capturedPrsScanned")?.value,
      3
    );
    assert.equal(
      delivery.kpis.find((k) => k.key === "merge-rate")?.value,
      null
    );
    assert.equal(
      delivery.kpis.find((k) => k.key === "mergedCount")?.value,
      null
    );
    assert.equal(
      delivery.kpis.find((k) => k.key === "mergedKloc")?.value,
      null
    );
    assert.equal(delivery.kpis.find((k) => k.key === "mergedLoc")?.value, null);
    assert.deepEqual(delivery.charts.prByRepo, []);
    assert.deepEqual(delivery.charts.prByState, []);
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-2486: prTrend agent/manual split — PR with created link counts as agent, without as manual", async () => {
  const { dir, db, prisma } = await openInsightsDb("local-insights-pr-split-");
  try {
    await db.query(
      "INSERT INTO sessions (id, status, started_at, ended_at, last_activity_at) VALUES ($1, $2, $3, $4, $3)",
      ["split-session", "completed", IN_WINDOW, "2026-06-20T11:00:00.000Z"]
    );

    await db.query(
      `INSERT INTO artifacts
         (id, identity_key, kind, repo_full_name, pr_number, created_at, last_seen_at)
       VALUES ($1, $2, 'pull_request', 'org/repo', $3, $4, $4)`,
      ["pr-agent", "pr:split-test:1", 1, IN_WINDOW]
    );
    await db.query(
      `INSERT INTO session_artifact_links
         (id, session_id, artifact_id, relation, method, evidence,
          extractor_version, observed_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        "sal-split-agent",
        "split-session",
        "pr-agent",
        ArtifactRefRelation.Created,
        ArtifactRefMethod.PrCreateOutput,
        "{}",
        1,
        IN_WINDOW,
        IN_WINDOW,
      ]
    );

    await db.query(
      `INSERT INTO artifacts
         (id, identity_key, kind, repo_full_name, pr_number, created_at, last_seen_at)
       VALUES ($1, $2, 'pull_request', 'org/repo', $3, $4, $4)`,
      ["pr-manual", "pr:split-test:2", 2, IN_WINDOW]
    );

    const delivery = await computeLocalInsights(
      prisma,
      InsightsSection.Delivery,
      "90",
      NOW
    );
    const { prTrend } = delivery.charts;

    assert.deepEqual(prTrend.series, [
      { key: "agent", label: "Agent-raised" },
      { key: "manual", label: "Manual/untracked" },
    ]);

    const dayPoint = prTrend.points.find((p) => p.date === "2026-06-20");
    assert.ok(dayPoint, "expected a prTrend point for 2026-06-20");
    assert.deepEqual(dayPoint.values, { agent: 1, manual: 1, merged: 2 });

    let sumAgent = 0;
    let sumManual = 0;
    let sumMerged = 0;
    for (const p of prTrend.points) {
      sumAgent += present(p.values.agent);
      sumManual += present(p.values.manual);
      sumMerged += present(p.values.merged);
    }
    assert.equal(sumAgent + sumManual, sumMerged);
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-2486: prTrend DISTINCT collapses two created links from different sessions into agent=1", async () => {
  const { dir, db, prisma } = await openInsightsDb("local-insights-pr-fanout-");
  try {
    for (const sessionId of ["fanout-s1", "fanout-s2"]) {
      await db.query(
        "INSERT INTO sessions (id, status, started_at, ended_at, last_activity_at) VALUES ($1, $2, $3, $4, $3)",
        [sessionId, "completed", IN_WINDOW, "2026-06-20T11:00:00.000Z"]
      );
    }

    await db.query(
      `INSERT INTO artifacts
         (id, identity_key, kind, repo_full_name, pr_number, created_at, last_seen_at)
       VALUES ($1, $2, 'pull_request', 'org/repo', $3, $4, $4)`,
      ["pr-fanout", "pr:fanout-test:99", 99, IN_WINDOW]
    );

    for (const [linkId, sessionId] of [
      ["sal-fanout-1", "fanout-s1"],
      ["sal-fanout-2", "fanout-s2"],
    ] as [string, string][]) {
      await db.query(
        `INSERT INTO session_artifact_links
           (id, session_id, artifact_id, relation, method, evidence,
            extractor_version, observed_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          linkId,
          sessionId,
          "pr-fanout",
          ArtifactRefRelation.Created,
          ArtifactRefMethod.PrCreateOutput,
          "{}",
          1,
          IN_WINDOW,
          IN_WINDOW,
        ]
      );
    }

    const delivery = await computeLocalInsights(
      prisma,
      InsightsSection.Delivery,
      "90",
      NOW
    );
    const dayPoint = delivery.charts.prTrend.points.find(
      (p) => p.date === "2026-06-20"
    );
    assert.ok(dayPoint, "expected a prTrend point for 2026-06-20");
    assert.deepEqual(dayPoint.values, { agent: 1, manual: 0, merged: 1 });
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-2951: Utilization Review backlog KPI counts every captured delivery PR; reviewQueue stays empty", async () => {
  const { dir, db, prisma } = await openInsightsDb("local-insights-backlog-");
  try {
    for (const [id, prNum] of [
      ["bk-1", 1],
      ["bk-2", 2],
      ["bk-3", 3],
    ] as [string, number][]) {
      await db.query(
        `INSERT INTO artifacts
           (id, identity_key, kind, repo_full_name, pr_number, created_at, last_seen_at)
         VALUES ($1, $2, 'pull_request', 'org/repo', $3, $4, $4)`,
        [id, `pr:backlog:${prNum}`, prNum, IN_WINDOW]
      );
    }

    const utilization = await computeLocalInsights(
      prisma,
      InsightsSection.Utilization,
      "90",
      NOW
    );
    assert.equal(utilization.kpis.find((k) => k.key === "backlog")?.value, 3);
    assert.deepEqual(utilization.charts.reviewQueue, []);
    assert.equal(
      utilization.tileAvailability?.["chart:reviewQueue"],
      "unavailable"
    );
    assert.equal(utilization.tileAvailability?.["kpi:backlog"], "unavailable");
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

function present<T>(value: T | null | undefined): T {
  if (value == null) {
    throw new Error("local insights must emit this value");
  }
  return value;
}
