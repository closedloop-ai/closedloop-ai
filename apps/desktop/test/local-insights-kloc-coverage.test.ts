import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { InsightsSection } from "@closedloop-ai/loops-api/insights";
import { test } from "vitest";
import { computeLocalInsights } from "../src/main/database/local-insights.js";
import { openInsightsDb } from "./local-insights-test-helpers.js";

process.env.TZ = "America/Chicago";

const NOW = new Date("2026-06-22T00:00:00.000Z");
const IN_WINDOW = "2026-06-20T10:00:00.000Z";
const INSERT_PR = `INSERT INTO artifacts
     (id, identity_key, kind, repo_full_name, pr_number, created_at, last_seen_at)
   VALUES ($1, $2, 'pull_request', $3, $4, $5, $5)`;

test("ISS-5412: KLOC captured is `—` (null), not 0.0, when no captured PR carries line counts", async () => {
  const { dir, db, prisma } = await openInsightsDb("local-insights-kloc-none-");
  try {
    for (const [id, prNumber] of [
      ["pr-unsized-a", 1],
      ["pr-unsized-b", 2],
    ] as const) {
      await db.query(INSERT_PR, [
        id,
        `pr:none/repo:${prNumber}`,
        "none/repo",
        prNumber,
        IN_WINDOW,
      ]);
    }

    const delivery = await computeLocalInsights(
      prisma,
      InsightsSection.Delivery,
      "90",
      NOW
    );
    const kloc = delivery.kpis.find((k) => k.key === "kloc");
    assert.equal(kloc?.value, null);
    assert.equal(kloc?.deltaPct, null);
    const unsized = delivery.kpis.find(
      (k) => k.key === "capturedPrsWithoutLoc"
    );
    assert.equal(unsized?.value, 2);
    assert.equal(unsized?.internal, true);
    assert.equal(delivery.kpis.find((k) => k.key === "pr-size")?.value, null);
    assert.equal(delivery.charts.klocTrend, undefined);
    assert.equal(
      delivery.kpis.find((k) => k.key === "mergedKloc")?.value,
      null
    );
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
