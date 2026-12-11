import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { test, vi } from "vitest";
import type * as ProjectionModule from "../src/main/database/session-list-trace-projection.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import type * as BoundedReadsModule from "../src/main/database/sync-source-bounded-reads.js";
import type * as SessionRowsModule from "../src/main/database/sync-source-session-rows.js";
import { selectSessionRows } from "../src/main/database/sync-source-session-rows.js";
import type * as TokenEventColumnsModule from "../src/main/database/token-event-columns.js";
import {
  insertSqliteEvent,
  insertSqliteSession,
} from "./sqlite-session-fixtures.js";

const NULL_METADATA_PROJECTION = /NULL AS metadata/;
const STORED_METADATA_PROJECTION = /\n\s*metadata AS metadata,/;
const rawReadTraps = vi.hoisted(() => ({
  selectEventRows: vi.fn(() => {
    throw new Error("raw event selector entered");
  }),
  selectTokenEventRows: vi.fn(() => {
    throw new Error("raw token-event selector entered");
  }),
}));
const projectionSeam = vi.hoisted(() => ({
  afterEnsure: vi.fn<() => Promise<void>>(),
}));
const sessionRowSeam = vi.hoisted(() => ({
  options: [] as Parameters<typeof SessionRowsModule.selectSessionRows>[2][],
}));

vi.mock(
  "../src/main/database/sync-source-bounded-reads.js",
  async (importOriginal) => {
    const original = await importOriginal<typeof BoundedReadsModule>();
    return { ...original, selectEventRows: rawReadTraps.selectEventRows };
  }
);

vi.mock(
  "../src/main/database/token-event-columns.js",
  async (importOriginal) => {
    const original = await importOriginal<typeof TokenEventColumnsModule>();
    return {
      ...original,
      selectTokenEventRows: rawReadTraps.selectTokenEventRows,
    };
  }
);

vi.mock(
  "../src/main/database/session-list-trace-projection.js",
  async (importOriginal) => {
    const original = await importOriginal<typeof ProjectionModule>();
    return {
      ...original,
      ensureSessionListTraceProjections: async (
        ...args: Parameters<typeof original.ensureSessionListTraceProjections>
      ) => {
        await original.ensureSessionListTraceProjections(...args);
        await projectionSeam.afterEnsure();
      },
    };
  }
);

vi.mock(
  "../src/main/database/sync-source-session-rows.js",
  async (importOriginal) => {
    const original = await importOriginal<typeof SessionRowsModule>();
    return {
      ...original,
      selectSessionRows: (
        ...args: Parameters<typeof original.selectSessionRows>
      ) => {
        sessionRowSeam.options.push(args[2]);
        return original.selectSessionRows(...args);
      },
    };
  }
);

test("list base rows omit metadata without changing the default load", async () => {
  const statements: string[] = [];
  const reader = {
    $queryRawUnsafe: (sql: string) => {
      statements.push(sql);
      return Promise.resolve([]);
    },
  } as unknown as Parameters<typeof selectSessionRows>[0];

  await selectSessionRows(reader, ["list-row"], { omitMetadata: true });
  await selectSessionRows(reader, ["detail-or-sync-row"]);

  assert.match(statements[0], NULL_METADATA_PROJECTION);
  assert.doesNotMatch(statements[1], NULL_METADATA_PROJECTION);
  assert.match(statements[1], STORED_METADATA_PROJECTION);
});

test("production list wiring bypasses raw stream selectors and sync assembly", async () => {
  projectionSeam.afterEnsure.mockReset().mockResolvedValue(undefined);
  sessionRowSeam.options.length = 0;
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss-12461-wiring-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "store"),
    detectBillingMode: () => "api",
  });
  try {
    await insertSqliteSession(db, "projection-wiring");
    db.syncSource.loadSyncedSessions = () => {
      throw new Error("sync assembler entered");
    };
    const response = await db.syncSource.projectSessionList?.({
      request: {
        ids: ["projection-wiring"],
        quality: "all",
        limit: 10,
        offset: 0,
      },
      computeTargetId: null,
      users: [],
    });
    assert.equal(response?.items[0]?.externalSessionId, "projection-wiring");
    assert.ok(sessionRowSeam.options.length > 0);
    assert.ok(
      sessionRowSeam.options.every((options) => options?.omitMetadata === true)
    );
    assert.equal(rawReadTraps.selectEventRows.mock.calls.length, 0);
    assert.equal(rawReadTraps.selectTokenEventRows.mock.calls.length, 0);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("production list repairs a projection invalidated before its read snapshot", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss-12461-read-race-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "store"),
    detectBillingMode: () => "api",
  });
  try {
    const sessionId = "projection-read-race";
    await insertSqliteSession(db, sessionId);
    projectionSeam.afterEnsure
      .mockReset()
      .mockResolvedValue(undefined)
      .mockImplementationOnce(() =>
        db.run(
          "DELETE FROM session_list_trace_projection WHERE session_id = $1",
          sessionId
        )
      );

    const response = await db.syncSource.projectSessionList?.({
      request: { ids: [sessionId], quality: "all", limit: 10, offset: 0 },
      computeTargetId: null,
      users: [],
    });

    assert.equal(response?.items[0]?.externalSessionId, sessionId);
    assert.ok(projectionSeam.afterEnsure.mock.calls.length >= 2);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("production list renders from its snapshot when invalidation outpaces repair", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss-12461-read-retry-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "store"),
    detectBillingMode: () => "api",
  });
  try {
    const sessionId = "projection-read-retry";
    await insertSqliteSession(db, sessionId);
    projectionSeam.afterEnsure
      .mockReset()
      .mockImplementation(() =>
        db.run(
          "DELETE FROM session_list_trace_projection WHERE session_id = $1",
          sessionId
        )
      );

    const response = await db.syncSource.projectSessionList?.({
      request: { ids: [sessionId], quality: "all", limit: 10, offset: 0 },
      computeTargetId: null,
      users: [],
    });

    assert.equal(response?.items[0]?.externalSessionId, sessionId);
    assert.ok(projectionSeam.afterEnsure.mock.calls.length >= 2);
    assert.equal(await projectionCount(db, sessionId), 0);
  } finally {
    projectionSeam.afterEnsure.mockReset().mockResolvedValue(undefined);
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("production page data attributes same-timestamp agent evidence before the next prompt", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss-12461-tie-order-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "store"),
    detectBillingMode: () => "api",
  });
  try {
    const sessionId = "projection-autonomy-tie";
    const firstPromptAt = "2026-09-21T11:00:00.000Z";
    const tieAt = "2026-09-21T11:01:40.000Z";
    await insertSqliteSession(db, sessionId, {
      status: "active",
      startedAt: firstPromptAt,
      updatedAt: tieAt,
      metadata: JSON.stringify({
        messages: [
          { role: "human", timestamp: firstPromptAt },
          { role: "human", timestamp: tieAt },
        ],
      }),
    });
    await insertSqliteEvent(db, sessionId, tieAt);
    await db.run(
      "UPDATE events SET event_type = 'AssistantMessage' WHERE session_id = $1",
      sessionId
    );

    const response = await db.syncSource.projectSessionList?.({
      request: {
        ids: [sessionId],
        autonomyTiers: ["high"],
        quality: "all",
        limit: 10,
        offset: 0,
      },
      computeTargetId: null,
      users: [],
    });

    assert.equal(response?.total, 1);
    assert.equal(response?.items[0]?.autonomy, 100);
    assert.equal(response?.items[0]?.steeringEpisodes, 1);
    assert.equal(
      response?.items[0]?.activityBuckets?.reduce(
        (total, bucket) => total + bucket.total,
        0
      ),
      3
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("production list reflects an event appended to an active session on the next read", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss-13721-append-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "store"),
    detectBillingMode: () => "api",
  });
  try {
    const sessionId = "projection-append";
    await insertSqliteSession(db, sessionId, { status: SESSION_STATUS.ACTIVE });
    await insertSqliteEvent(db, sessionId, "2026-09-21T11:01:00.000Z");
    const read = () => listFirstItem(db, [sessionId]);
    const first = await read();
    await insertSqliteEvent(db, sessionId, "2026-09-21T11:09:00.000Z");

    const second = await read();

    assert.equal(
      first?.lastActivityAt.toISOString(),
      "2026-09-21T11:01:00.000Z"
    );
    assert.equal(
      second?.lastActivityAt.toISOString(),
      "2026-09-21T11:09:00.000Z"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("production list serves a current persisted active projection as stored", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss-13721-stored-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "store"),
    detectBillingMode: () => "api",
  });
  try {
    const sessionId = "projection-stored";
    await insertSqliteSession(db, sessionId, { status: SESSION_STATUS.ACTIVE });
    await listFirstItem(db, [sessionId]);
    await db.run(
      `UPDATE session_list_trace_projection
          SET payload = json_set(payload, '$.agentCount', 7)
        WHERE session_id = $1`,
      sessionId
    );

    const item = await listFirstItem(db, [sessionId]);

    assert.equal(item?.agentCount, 7);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("production list persists active and inactive projections from one chunk", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss-13721-chunk-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "store"),
    detectBillingMode: () => "api",
  });
  try {
    await insertSqliteSession(db, "chunk-active", {
      status: SESSION_STATUS.ACTIVE,
    });
    await insertSqliteSession(db, "chunk-inactive", {
      status: SESSION_STATUS.INACTIVE,
    });

    await listFirstItem(db, ["chunk-active", "chunk-inactive"]);

    assert.equal(await projectionCount(db, "chunk-active"), 1);
    assert.equal(await projectionCount(db, "chunk-inactive"), 1);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("production list follows a branch that a sibling session's later push made current", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss-13721-branch-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "store"),
    detectBillingMode: () => "api",
  });
  try {
    const sessionId = "branch-owner";
    await insertSqliteSession(db, sessionId, { status: SESSION_STATUS.ACTIVE });
    await insertSqliteSession(db, "branch-sibling", {
      status: SESSION_STATUS.INACTIVE,
    });
    await insertBranchLink(db, sessionId, "pushed", "git_push", "11:02");
    await insertBranchLink(db, sessionId, "unpushed", "git_commit", "11:03");
    const first = await listFirstItem(db, [sessionId]);
    await insertLinkRow(
      db,
      "branch-sibling",
      "artifact-unpushed",
      "git_push",
      "11:04"
    );

    const second = await listFirstItem(db, [sessionId]);

    assert.equal(first?.branch, "feature/pushed");
    assert.equal(second?.branch, "feature/unpushed");
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

async function insertBranchLink(
  db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>,
  sessionId: string,
  key: string,
  method: string,
  observedTime: string
) {
  await db.run(
    `INSERT INTO artifacts
       (id, identity_key, kind, repo_full_name, branch_name, created_at, last_seen_at)
     VALUES ($1, $2, 'branch', 'closedloop-ai/closedloop-ai', $3, $4, $4)`,
    `artifact-${key}`,
    `ik-${key}`,
    `feature/${key}`,
    "2026-09-21T11:00:00.000Z"
  );
  await insertLinkRow(db, sessionId, `artifact-${key}`, method, observedTime);
}

async function insertLinkRow(
  db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>,
  sessionId: string,
  artifactId: string,
  method: string,
  observedTime: string
) {
  const observedAt = `2026-09-21T${observedTime}:00.000Z`;
  await db.run(
    `INSERT INTO session_artifact_links
       (id, session_id, artifact_id, relation, method, evidence, is_primary,
        extractor_version, observed_at, created_at)
     VALUES ($1, $2, $3, 'created', $4, 'e', 0, 7, $5, $5)`,
    `${sessionId}:${artifactId}`,
    sessionId,
    artifactId,
    method,
    observedAt
  );
}

async function listFirstItem(
  db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>,
  ids: string[]
) {
  const response = await db.syncSource.projectSessionList?.({
    request: { ids, quality: "all", limit: 10, offset: 0 },
    computeTargetId: null,
    users: [],
  });
  return response?.items[0];
}

async function projectionCount(
  db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>,
  sessionId: string
): Promise<number> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    Array<{ count: number | bigint }>
  >(
    "SELECT COUNT(*) AS count FROM session_list_trace_projection WHERE session_id = $1",
    sessionId
  );
  return Number(rows[0]?.count ?? 0);
}
