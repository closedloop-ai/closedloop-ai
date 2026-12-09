import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { InsightsSection } from "@closedloop-ai/loops-api/insights";
import { test } from "vitest";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { insertSqliteSession } from "./sqlite-session-fixtures.js";

const PINNED_NOW = "2026-06-07T12:00:00.000Z";
const IN_WINDOW_STARTED_AT = "2026-06-05T09:00:00.000Z";

test("date-windowed dashboard reads run on the store's injected clock", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dashboard-store-clock-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "metered_api",
    now: () => PINNED_NOW,
  });

  try {
    await insertSqliteSession(db, "store-clock-session", {
      startedAt: IN_WINDOW_STARTED_AT,
      updatedAt: IN_WINDOW_STARTED_AT,
    });

    const utilization = await db.dashboard.getInsights(
      InsightsSection.Utilization,
      "7"
    );

    assert.equal(
      utilization.kpis.find((stat) => stat.key === "sessions")?.value,
      1
    );

    const laterWindow = await db.dashboard.getInsights(
      InsightsSection.Utilization,
      "7",
      new Date("2026-08-07T12:00:00.000Z")
    );

    assert.equal(
      laterWindow.kpis.find((stat) => stat.key === "sessions")?.value,
      0
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
