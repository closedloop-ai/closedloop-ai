import assert from "node:assert/strict";
import {
  InsightsPeriod,
  InsightsSection,
} from "@closedloop-ai/loops-api/insights";
import { test } from "vitest";
import { computeLocalInsights } from "../src/main/database/local-insights.js";
import { openTestPrisma, type RawDb } from "./prisma-test-utils.js";

process.env.TZ = "America/Chicago";

const NOW = new Date("2026-06-22T00:00:00.000Z");
const IN_WINDOW = "2026-06-20T10:00:00.000Z";

type CapturedPr = {
  id: string;
  number: number;
};

async function seedCapturedPrs(db: RawDb, prs: readonly CapturedPr[]) {
  for (const pr of prs) {
    await db.query(
      `INSERT INTO artifacts
         (id, identity_key, kind, repo_full_name, pr_number, created_at, last_seen_at)
       VALUES ($1, $2, 'pull_request', 'org/repo', $3, $4, $4)`,
      [pr.id, `pr:org/repo:${pr.number}`, pr.number, IN_WINDOW]
    );
  }
}

function deliveryKpi(
  kpis: readonly { key: string; value: number | null; sub: string }[],
  key: string
): { key: string; value: number | null; sub: string } {
  return (
    kpis.find((k) => k.key === key) ?? {
      key,
      value: null,
      sub: `MISSING: delivery response emitted no ${key} KPI`,
    }
  );
}

test("ISS-5414 × ISS-5412: an unknown KLOC still carries the clause that says why", async () => {
  const { db, prisma, close } = await openTestPrisma();
  try {
    await seedCapturedPrs(db, [
      { id: "pr-unsized-a", number: 1 },
      { id: "pr-unsized-b", number: 2 },
    ]);

    const delivery = await computeLocalInsights(
      prisma,
      InsightsSection.Delivery,
      InsightsPeriod.Quarter,
      NOW
    );

    assert.equal(deliveryKpi(delivery.kpis, "kloc").value, null);
    assert.equal(deliveryKpi(delivery.kpis, "capturedPrsScanned").value, 2);
    assert.equal(
      deliveryKpi(delivery.kpis, "kloc").sub,
      "thousands of lines changed in captured PRs · sized 0 of 2 captured PRs scanned"
    );
    assert.equal(
      deliveryKpi(delivery.kpis, "pr-size").sub,
      "median lines changed per captured PR · sized 0 of 2 captured PRs scanned"
    );
  } finally {
    await close();
  }
});

test("ISS-5414: an empty window leaves both captions unqualified", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const delivery = await computeLocalInsights(
      prisma,
      InsightsSection.Delivery,
      InsightsPeriod.Quarter,
      NOW
    );

    assert.equal(deliveryKpi(delivery.kpis, "capturedPrsScanned").value, 0);
    assert.equal(
      deliveryKpi(delivery.kpis, "kloc").sub,
      "thousands of lines changed in captured PRs"
    );
    assert.equal(
      deliveryKpi(delivery.kpis, "pr-size").sub,
      "median lines changed per captured PR"
    );
  } finally {
    await close();
  }
});
