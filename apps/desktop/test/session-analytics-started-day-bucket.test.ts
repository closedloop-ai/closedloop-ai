import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { afterAll, test } from "vitest";
import { upsertSessionAnalyticsRollup } from "../src/main/database/session-analytics-rollup.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { ROLLUP_OPTS } from "./rollup-options-test-utils.js";

const originalTz = process.env.TZ;
process.env.TZ = "America/Chicago";
afterAll(() => {
  if (originalTz === undefined) {
    Reflect.deleteProperty(process.env, "TZ");
  } else {
    process.env.TZ = originalTz;
  }
});

const NOW = "2026-07-29T12:00:00.000Z";
const NEAR_MIDNIGHT_STARTED_AT = "2026-03-10T02:30:00.000Z";
const NEAR_MIDNIGHT_UTC_DAY = "2026-03-10";
const UNSHAPED_STARTED_AT = "not-a-timestamp";

type StartedDayRow = { started_day: string | null };

async function rolledUpStartedDays(
  startedAt: string,
  sessionId: string
): Promise<string | null> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "started-day-bucket-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "api",
    now: () => NOW,
  });
  try {
    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, updated_at)
       VALUES ($1, $2, 'claude_code', $3, $4)`,
      sessionId,
      SESSION_STATUS.INACTIVE,
      startedAt,
      NOW
    );

    await db.prisma.write((client) =>
      client.$transaction((tx) =>
        upsertSessionAnalyticsRollup(tx, sessionId, NOW, ROLLUP_OPTS)
      )
    );

    const analytics = await db.prisma.client.$queryRawUnsafe<StartedDayRow[]>(
      "SELECT started_day FROM session_analytics WHERE session_id = $1",
      sessionId
    );
    return analytics[0].started_day;
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}

test("ISS-7579: the rollup started_day column buckets the UTC day, not the local one", async () => {
  const startedDay = await rolledUpStartedDays(
    NEAR_MIDNIGHT_STARTED_AT,
    "sess-near-midnight"
  );
  assert.equal(startedDay, NEAR_MIDNIGHT_UTC_DAY);
});

test("ISS-7579: the rollup started_day column is NULL for a started_at with no leading date", async () => {
  const startedDay = await rolledUpStartedDays(
    UNSHAPED_STARTED_AT,
    "sess-unshaped-started-at"
  );
  assert.equal(startedDay, null);
});
