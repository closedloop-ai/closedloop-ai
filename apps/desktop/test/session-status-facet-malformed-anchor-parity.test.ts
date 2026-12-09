import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  DISPLAYED_SESSION_STATUS,
  SESSION_STATUS,
} from "@repo/api/src/types/session-status";
import { test } from "vitest";
import type { SessionAttributionResolverCache } from "../src/main/agent-sync/agent-session-attribution.js";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { SESSION_EPOCH_TIMESTAMP } from "../src/main/agent-sync/session-date-window.js";
import { recomputeSessionLastActivityAt } from "../src/main/database/write-core.js";
import { servedSessionActivityAt } from "../src/main/session/session-activity-anchor.js";
import { projectDisplayedSharedStatus } from "../src/main/session/shared-agent-session-status.js";
import { openTestDb } from "./agent-db-test-utils.js";
import { recentActivityAt } from "./shared-agent-sessions-test-helpers.js";

const SESSION_ID = "malformed-started-at";
const MALFORMED_STARTED_AT = "not-a-date";
const UNPARSEABLE_EVENT_AT = "0000-00-00T00:00:00Z";

function emptyAttributionCache(): SessionAttributionResolverCache {
  return {
    attributionByCwd: new Map(),
    repoFullNameByPath: new Map(),
  };
}

test("ISS-6795: a malformed `started_at` resolves to the same activity instant on the stored column and the hydrated fold", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss6795-anchor-parity-"));
  const db = await openTestDb(dir);
  const eventAt = recentActivityAt();
  try {
    await db.run(
      `INSERT INTO sessions
         (id, status, started_at, updated_at, ended_at, harness, billing_mode, awaiting_input_since, last_activity_at)
       VALUES ($1, $2, $3, $4, NULL, 'claude', 'api', NULL, $5)`,
      SESSION_ID,
      SESSION_STATUS.ACTIVE,
      MALFORMED_STARTED_AT,
      eventAt,
      SESSION_EPOCH_TIMESTAMP
    );
    for (const [suffix, createdAt] of [
      ["unparseable", UNPARSEABLE_EVENT_AT],
      ["recent", eventAt],
    ] as const) {
      await db.run(
        "INSERT INTO events (id, session_id, event_type, created_at) VALUES ($1, $2, 'tool_use', $3)",
        `${SESSION_ID}-${suffix}`,
        SESSION_ID,
        createdAt
      );
    }

    await db.prisma.write((client) =>
      client.$transaction((tx) =>
        recomputeSessionLastActivityAt(tx, SESSION_ID)
      )
    );
    const [storedRow] = await db.prisma.client.$queryRawUnsafe<
      { last_activity_at: string }[]
    >("SELECT last_activity_at FROM sessions WHERE id = $1", SESSION_ID);
    assert.equal(storedRow?.last_activity_at, eventAt);

    const [hydrated] = (await db.syncSource.loadSyncedSessions(
      [SESSION_ID],
      emptyAttributionCache()
    )) as SyncedAgentSession[];
    assert.ok(hydrated);
    assert.equal(hydrated.lastActivityAt, eventAt);
    assert.equal(
      servedSessionActivityAt(hydrated).toISOString(),
      new Date(eventAt).toISOString()
    );

    assert.equal(
      projectDisplayedSharedStatus(hydrated),
      DISPLAYED_SESSION_STATUS.ACTIVE
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
