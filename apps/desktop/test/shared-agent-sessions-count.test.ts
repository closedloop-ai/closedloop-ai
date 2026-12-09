import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { test } from "vitest";
import type { AgentSessionSyncSource } from "../src/main/agent-sync/agent-session-sync-source.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { getSharedAgentSessions } from "../src/main/session/shared-agent-sessions-api.js";
import type { SharedAgentSessionsListRequest } from "../src/shared/shared-agent-sessions-contract.js";

type SqliteDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

type SeedSession = {
  id: string;
  status: string;
  startedAt: string;
  endedAt?: string | null;
  awaitingInputSince?: string | null;
  harness?: string | null;
  userId?: string | null;
};

const VISIT = "2026-03-12T00:00:00.000Z";

async function insertSession(db: SqliteDb, seed: SeedSession): Promise<void> {
  await db.run(
    `INSERT INTO sessions
       (id, status, started_at, updated_at, ended_at, harness, billing_mode, awaiting_input_since, user_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    seed.id,
    seed.status,
    seed.startedAt,
    "2026-06-01T00:00:00.000Z",
    seed.endedAt ?? null,
    seed.harness ?? "claude",
    "api",
    seed.awaitingInputSince ?? null,
    seed.userId ?? null
  );
}

async function openTempDb(): Promise<{ db: SqliteDb; dir: string }> {
  const dir = await mkdtemp(
    path.join(os.tmpdir(), "agent-dashboard-sqlite-count-")
  );
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "api",
    now: () => "2026-06-07T12:00:00.000Z",
  });
  return { db, dir };
}

async function seedRetiredSpellingStraggler(db: SqliteDb): Promise<void> {
  await insertSession(db, {
    id: "straggler-retired-spelling",
    status: "completed",
    startedAt: "2026-03-10T10:00:00.000Z",
    endedAt: "2026-03-13T10:30:00.000Z",
  });
}

async function seedCorpus(db: SqliteDb): Promise<void> {
  await insertSession(db, {
    id: "c-after-1",
    status: "inactive",
    startedAt: "2026-03-10T10:00:00.000Z",
    endedAt: "2026-03-13T10:00:00.000Z",
  });
  await insertSession(db, {
    id: "c-after-2",
    status: "inactive",
    startedAt: "2026-03-11T10:00:00.000Z",
    endedAt: "2026-03-12T10:00:00.000Z",
  });
  await insertSession(db, {
    id: "c-before",
    status: "inactive",
    startedAt: "2026-03-01T10:00:00.000Z",
    endedAt: "2026-03-05T10:00:00.000Z",
  });
  await insertSession(db, {
    id: "c-null-end",
    status: "inactive",
    startedAt: "2026-03-11T10:00:00.000Z",
    endedAt: null,
  });
  await insertSession(db, {
    id: "c-offset-after",
    status: "inactive",
    startedAt: "2026-03-11T10:00:00.000Z",
    endedAt: "2026-03-11T20:00:00.000-05:00",
  });
  await insertSession(db, {
    id: "c-malformed-end",
    status: "inactive",
    startedAt: "2026-03-11T10:00:00.000Z",
    endedAt: "not-a-timestamp",
  });
  await insertSession(db, {
    id: "e-after",
    status: "error",
    startedAt: "2026-03-10T10:00:00.000Z",
    endedAt: "2026-03-13T11:00:00.000Z",
  });
  await insertSession(db, {
    id: "a-after",
    status: "inactive",
    startedAt: "2026-03-10T10:00:00.000Z",
    endedAt: "2026-03-13T09:00:00.000Z",
  });
  await insertSession(db, {
    id: "active-1",
    status: "active",
    startedAt: "2026-03-12T10:00:00.000Z",
    endedAt: null,
  });
  await insertSession(db, {
    id: "waiting-1",
    status: "running",
    startedAt: "2026-03-12T10:00:00.000Z",
    awaitingInputSince: "2026-03-12T12:00:00.000Z",
    endedAt: null,
  });
}

test("FEA-4142: count-only reads match the hydrated total and hydrate no rows", async () => {
  const { db, dir } = await openTempDb();
  try {
    await seedCorpus(db);
    await seedRetiredSpellingStraggler(db);
    const withCount = db.syncSource as AgentSessionSyncSource;
    assert.ok(
      typeof withCount.countSessions === "function",
      "the SQLite sync source must expose countSessions"
    );
    const reference: AgentSessionSyncSource = {
      ...withCount,
      countSessions: undefined,
    };

    const filters: SharedAgentSessionsListRequest[] = [
      { statuses: [SESSION_STATUS.INACTIVE], completedAfter: VISIT, limit: 1 },
      { status: SESSION_STATUS.INACTIVE, completedAfter: VISIT },
      { statuses: [SESSION_STATUS.INACTIVE] },
      { statuses: ["failed"] },
      { status: SESSION_STATUS.ERROR },
      { statuses: ["active"] },
      { statuses: ["waiting"] },
      { statuses: [SESSION_STATUS.INACTIVE, "failed"], completedAfter: VISIT },
      { completedAfter: VISIT },
      {},
    ];

    for (const filter of filters) {
      const viaCount = await getSharedAgentSessions(withCount, {
        ...filter,
        countOnly: true,
      });
      const viaHydrate = await getSharedAgentSessions(reference, filter);
      assert.equal(
        viaCount.total,
        viaHydrate.total,
        `count/hydrate total mismatch for ${JSON.stringify(filter)}`
      );
      assert.deepEqual(
        viaCount.items,
        [],
        `count-only read hydrated rows for ${JSON.stringify(filter)}`
      );
      assert.equal(viaCount.idleCount, 0);
      assert.equal(viaCount.viewerScope, "self");
    }

    const badge = await getSharedAgentSessions(withCount, {
      statuses: [SESSION_STATUS.INACTIVE],
      completedAfter: VISIT,
      limit: 1,
      countOnly: true,
    });
    assert.equal(
      badge.total,
      4,
      "four inactive sessions since the visit (incl. the offset-form row and the once-abandoned row, excl. the malformed row)"
    );

    const allInactive = await getSharedAgentSessions(withCount, {
      statuses: [SESSION_STATUS.INACTIVE],
      countOnly: true,
    });
    assert.equal(
      allInactive.total,
      7,
      "seven terminal-not-failed rows regardless of ended_at"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-4142: compact substantive quality uses the same filtered COUNT", async () => {
  const { db, dir } = await openTempDb();
  try {
    await seedCorpus(db);
    const base = db.syncSource as AgentSessionSyncSource;
    let countCalls = 0;
    const source: AgentSessionSyncSource = {
      ...base,
      countSessions: (filters) => {
        countCalls += 1;
        return base.countSessions?.(filters) ?? 0;
      },
    };

    countCalls = 0;
    const counted = await getSharedAgentSessions(source, {
      statuses: [SESSION_STATUS.INACTIVE],
      completedAfter: VISIT,
      countOnly: true,
    });
    assert.equal(countCalls, 1, "count-expressible read uses countSessions");
    assert.equal(counted.total, 4);

    countCalls = 0;
    const gated = await getSharedAgentSessions(source, {
      statuses: [SESSION_STATUS.INACTIVE],
      completedAfter: VISIT,
      quality: "substantive",
      countOnly: true,
    });
    assert.equal(
      countCalls,
      1,
      "substantive gate uses the compact filtered count path"
    );
    const hydrated = await getSharedAgentSessions(source, {
      statuses: [SESSION_STATUS.INACTIVE],
      completedAfter: VISIT,
      quality: "substantive",
      sortBy: "cost",
    });
    assert.equal(countCalls, 1, "the full-row read does not take COUNT");
    assert.equal(gated.total, hydrated.total);
    assert.equal(gated.viewerScope, "self");
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
