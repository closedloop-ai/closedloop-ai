import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { LaunchThreadSource } from "@repo/lib/harness/launch-attribution";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentDashboardDesignSystemRuntimeOptions } from "../src/main/dashboard/agent-dashboard-runtime-options.js";
import { readAgentDashboardSessionList } from "../src/main/dashboard/agent-dashboard-session-list-projection.js";
import type * as BuilderModule from "../src/main/database/session-list-trace-builder.js";
import {
  claimMissingActiveProjections,
  promoteClaimedProjections,
  readSessionListTraceProjections,
  SESSION_LIST_TRACE_PROJECTION_REVISION,
} from "../src/main/database/session-list-trace-projection.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  insertSqliteAgent,
  insertSqliteEvent,
  insertSqliteSession,
} from "./sqlite-session-fixtures.js";

const buildSeam = vi.hoisted(() => ({
  builds: 0,
  afterBuild: undefined as undefined | (() => Promise<void>),
}));

vi.mock(
  "../src/main/database/session-list-trace-builder.js",
  async (importOriginal) => {
    const original = await importOriginal<typeof BuilderModule>();
    return {
      ...original,
      buildSessionListTraceProjection: async (
        ...args: Parameters<typeof original.buildSessionListTraceProjection>
      ) => {
        buildSeam.builds += 1;
        const projection = await original.buildSessionListTraceProjection(
          ...args
        );
        await buildSeam.afterBuild?.();
        return projection;
      },
    };
  }
);

type Db = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

const SESSION_ID = "active-reuse";
const STARTED_AT = "2026-09-21T11:00:00.000Z";
let dir: string;
let db: Db;

beforeEach(async () => {
  buildSeam.builds = 0;
  buildSeam.afterBuild = undefined;
  dir = await mkdtemp(path.join(os.tmpdir(), "iss-13645-"));
  db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "store"),
    detectBillingMode: () => "api",
  });
  await insertSqliteSession(db, SESSION_ID, {
    status: "active",
    startedAt: STARTED_AT,
    updatedAt: STARTED_AT,
  });
  await insertSqliteEvent(db, SESSION_ID, "2026-09-21T11:01:00.000Z");
});

afterEach(async () => {
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

describe("active session list projection reuse", () => {
  it("reuses an unchanged active projection without rebuilding", async () => {
    const first = await readList();
    const buildsAfterFirst = buildSeam.builds;
    assert.equal(buildsAfterFirst, 1);
    assert.equal(await currentProjectionCount(), 1);

    const second = await readList();

    assert.equal(buildSeam.builds, buildsAfterFirst);
    assert.deepEqual(second, first);
  });

  const mutations: [string, () => Promise<void>][] = [
    [
      "event",
      () => insertSqliteEvent(db, SESSION_ID, "2026-09-21T11:05:00.000Z"),
    ],
    [
      "token event",
      () =>
        db.run(
          `INSERT INTO token_events
             (session_id, transport_id, model, created_at, input_tokens,
              input_cost_usd_estimated)
           VALUES ($1, 'reuse-token', 'gpt-reuse', $2, 1, 0.25)`,
          SESSION_ID,
          "2026-09-21T11:05:00.000Z"
        ),
    ],
    ["agent", () => insertSqliteAgent(db, SESSION_ID, "reuse-agent")],
    [
      "token usage",
      () =>
        db.run(
          "INSERT INTO token_usage (session_id, model, input_tokens) VALUES ($1, 'gpt-usage', 7)",
          SESSION_ID
        ),
    ],
    [
      "viewership",
      () =>
        db.run(
          "INSERT INTO session_viewership (session_id, first_viewed_at) VALUES ($1, $2)",
          SESSION_ID,
          "2026-09-21T11:07:00.000Z"
        ),
    ],
    [
      "ended_at",
      () =>
        db.run(
          "UPDATE sessions SET ended_at = $2 WHERE id = $1",
          SESSION_ID,
          "2026-09-21T11:08:00.000Z"
        ),
    ],
    [
      "session metadata",
      () =>
        db.run(
          "UPDATE sessions SET metadata = $2, updated_at = $3 WHERE id = $1",
          SESSION_ID,
          JSON.stringify({
            messages: [{ role: "human", timestamp: STARTED_AT }],
          }),
          "2026-09-21T11:06:00.000Z"
        ),
    ],
  ];

  for (const [category, mutate] of mutations) {
    it(`rebuilds on the next read after a ${category} change`, async () => {
      await readList();
      await mutate();
      const before = buildSeam.builds;

      const reused = await readList();
      assert.ok(buildSeam.builds > before);

      await clearProjections();
      assert.deepEqual(await readList(), reused);
    });
  }

  it("keeps a projection through an active to inactive transition", async () => {
    await readList();
    await db.run(
      "UPDATE sessions SET status = 'inactive' WHERE id = $1",
      SESSION_ID
    );
    const before = buildSeam.builds;

    const afterTransition = await readList();

    assert.equal(buildSeam.builds, before);
    await clearProjections();
    assert.deepEqual(await readList(), afterTransition);
  });

  it("never serves a projection built before a write that landed mid-build", async () => {
    await readList();
    await clearProjections();
    buildSeam.afterBuild = async () => {
      buildSeam.afterBuild = undefined;
      await insertSqliteEvent(db, SESSION_ID, "2026-09-21T11:09:00.000Z");
    };

    const raced = await readList();

    const stored = await db.prisma.read((reader) =>
      readSessionListTraceProjections(reader, [SESSION_ID])
    );
    assert.equal(
      stored.get(SESSION_ID)?.lastActivityAt,
      "2026-09-21T11:09:00.000Z"
    );
    await clearProjections();
    assert.deepEqual(await readList(), raced);
  });

  it("does not promote a stale build onto a newer claim", async () => {
    await readList();
    const built = await db.prisma.read((reader) =>
      readSessionListTraceProjections(reader, [SESSION_ID])
    );
    await clearProjections();
    const first = await claimMissingActiveProjections(db.prisma, [SESSION_ID]);
    await insertSqliteEvent(db, SESSION_ID, "2026-09-21T11:09:00.000Z");
    const second = await claimMissingActiveProjections(db.prisma, [SESSION_ID]);

    await promoteClaimedProjections(db.prisma, first, built);
    assert.equal(await currentProjectionCount(), 0);

    await promoteClaimedProjections(db.prisma, second, built);
    assert.equal(await currentProjectionCount(), 1);
  });

  it("does not claim a session that already has a current projection", async () => {
    await readList();

    const claims = await claimMissingActiveProjections(db.prisma, [SESSION_ID]);

    assert.equal(claims.size, 0);
    assert.equal(await currentProjectionCount(), 1);
  });

  it("rebuilds a current-revision row whose payload is malformed", async () => {
    const first = await readList();
    await db.run(
      "UPDATE session_list_trace_projection SET payload = $2 WHERE session_id = $1",
      SESSION_ID,
      JSON.stringify({ malformed: true })
    );
    const before = buildSeam.builds;

    const repaired = await readList();

    assert.ok(buildSeam.builds > before);
    assert.deepEqual(repaired, first);
    const afterRepair = buildSeam.builds;
    const reread = await db.prisma.read((reader) =>
      readSessionListTraceProjections(reader, [SESSION_ID])
    );
    assert.equal(reread.size, 1);

    assert.deepEqual(await readList(), first);
    assert.equal(buildSeam.builds, afterRepair);
  });

  it("rebuilds a current-revision row whose payload is not JSON", async () => {
    const first = await readList();
    await db.run(
      "UPDATE session_list_trace_projection SET payload = $2 WHERE session_id = $1",
      SESSION_ID,
      "legacy"
    );
    const before = buildSeam.builds;

    const repaired = await readList();

    assert.ok(buildSeam.builds > before);
    assert.deepEqual(repaired, first);
    const afterRepair = buildSeam.builds;
    assert.deepEqual(await readList(), first);
    assert.equal(buildSeam.builds, afterRepair);
  });

  it("reads a current-revision row stored as a JSONB blob without rebuilding", async () => {
    const first = await readList();
    await db.run(
      "UPDATE session_list_trace_projection SET payload = jsonb(payload) WHERE session_id = $1",
      SESSION_ID
    );
    const before = buildSeam.builds;

    assert.deepEqual(await readList(), first);
    assert.equal(buildSeam.builds, before);
  });

  it("writes nothing when no active session needs a claim or promotion", async () => {
    await readList();
    const writes = vi.spyOn(db.prisma, "write");

    const claims = await claimMissingActiveProjections(db.prisma, [SESSION_ID]);
    await promoteClaimedProjections(db.prisma, claims, new Map());

    assert.equal(writes.mock.calls.length, 0);
    writes.mockRestore();
  });

  it("ignores a stale-revision row", async () => {
    const first = await readList();
    await db.run(
      "UPDATE session_list_trace_projection SET revision = revision - 1 WHERE session_id = $1",
      SESSION_ID
    );
    const before = buildSeam.builds;

    expect(await readList()).toEqual(first);
    assert.ok(buildSeam.builds > before);
  });

  it("holds one projection row per session", async () => {
    await readList();
    await insertSqliteEvent(db, SESSION_ID, "2026-09-21T11:05:00.000Z");
    await readList();
    await readList();

    const rows = await db.prisma.client.$queryRawUnsafe<
      Array<{ count: number | bigint }>
    >("SELECT COUNT(*) AS count FROM session_list_trace_projection");
    assert.equal(Number(rows[0]?.count), 1);
  });
});

describe("active session list projection reuse across edge data", () => {
  it("rebuilds when an event ties an existing one on timestamp, and reuses the result", async () => {
    const tieAt = "2026-09-21T11:01:00.000Z";
    const first = await readList();
    await db.run(
      `INSERT INTO events (id, session_id, event_type, tool_name, created_at)
       VALUES ('a-tie-error', $1, 'tool_error', 'Bash', $2)`,
      SESSION_ID,
      tieAt
    );
    const before = buildSeam.builds;

    const rebuilt = await readList();

    assert.ok(buildSeam.builds > before);
    assert.equal(first[0]?.toolUseCount, 0);
    assert.equal(first[0]?.errorCount, 0);
    assert.equal(rebuilt[0]?.toolUseCount, 1);
    assert.equal(rebuilt[0]?.errorCount, 1);
    const afterRebuild = buildSeam.builds;
    assert.deepEqual(await readList(), rebuilt);
    assert.equal(buildSeam.builds, afterRebuild);
    await clearProjections();
    assert.deepEqual(await readList(), rebuilt);
  });

  it("rebuilds when a token event ties another on timestamp and model", async () => {
    const tieAt = "2026-09-21T11:05:00.000Z";
    await insertTokenEvent("tie-b", tieAt);
    const first = await readList();
    await insertTokenEvent("tie-a", tieAt);
    const before = buildSeam.builds;

    const rebuilt = await readList();

    assert.ok(buildSeam.builds > before);
    assert.notDeepEqual(rebuilt[0]?.activityBuckets, first[0]?.activityBuckets);
    const afterRebuild = buildSeam.builds;
    assert.deepEqual(await readList(), rebuilt);
    assert.equal(buildSeam.builds, afterRebuild);
    await clearProjections();
    assert.deepEqual(await readList(), rebuilt);
  });

  it("changes the reused autonomy once a person first views an agent-spawned session", async () => {
    await db.run(
      "UPDATE sessions SET metadata = $2, updated_at = $3 WHERE id = $1",
      SESSION_ID,
      JSON.stringify({
        harnessLaunchAttribution: { threadSource: LaunchThreadSource.Subagent },
        messages: [
          { role: "human", timestamp: STARTED_AT },
          { role: "assistant", timestamp: "2026-09-21T11:02:00.000Z" },
          { role: "human", timestamp: "2026-09-21T11:30:00.000Z" },
        ],
      }),
      "2026-09-21T11:31:00.000Z"
    );
    const unviewed = await readList();
    assert.deepEqual(await readList(), unviewed);
    await db.run(
      "INSERT INTO session_viewership (session_id, first_viewed_at) VALUES ($1, $2)",
      SESSION_ID,
      "2026-09-21T11:32:00.000Z"
    );

    const viewed = await readList();

    assert.notEqual(viewed[0]?.autonomy, unviewed[0]?.autonomy);
    await clearProjections();
    assert.deepEqual(await readList(), viewed);
  });

  const legacyMetadata: [string, string][] = [
    ["unparseable JSON", "{not json"],
    ["a JSON array", "[1, 2]"],
    ["a JSON null", "null"],
    [
      "a transcript with a null timestamp",
      JSON.stringify({ messages: [{ role: "human", timestamp: null }] }),
    ],
    ["a non-object transcript entry", JSON.stringify({ messages: ["legacy"] })],
  ];
  for (const [label, metadata] of legacyMetadata) {
    it(`reuses the projection of a session whose metadata is ${label}`, async () => {
      await db.run(
        "UPDATE sessions SET metadata = $2 WHERE id = $1",
        SESSION_ID,
        metadata
      );
      const first = await readList();
      assert.equal(await currentProjectionCount(), 1);
      const before = buildSeam.builds;

      assert.deepEqual(await readList(), first);

      assert.equal(buildSeam.builds, before);
      await clearProjections();
      assert.deepEqual(await readList(), first);
    });
  }

  it("reuses the projection of a session with an unparseable start", async () => {
    await db.run(
      "UPDATE sessions SET started_at = 'not-a-date' WHERE id = $1",
      SESSION_ID
    );
    const first = await readList();
    const before = buildSeam.builds;

    assert.deepEqual(await readList(), first);

    assert.equal(buildSeam.builds, before);
    assert.equal(await currentProjectionCount(), 1);
  });

  const legacyPayloads: [string, string][] = [
    ["a JSON array", "[]"],
    ["a JSON null", "null"],
    ["an empty object", "{}"],
    [
      "a count that is negative",
      JSON.stringify({
        agentCount: -1,
        errorCount: 0,
        fields: {},
        lastActivityAt: null,
        toolUseCount: 0,
      }),
    ],
    [
      "a count that is fractional",
      JSON.stringify({
        agentCount: 0.5,
        errorCount: 0,
        fields: {},
        lastActivityAt: null,
        toolUseCount: 0,
      }),
    ],
    [
      "a payload missing its fields",
      JSON.stringify({
        agentCount: 0,
        errorCount: 0,
        lastActivityAt: null,
        toolUseCount: 0,
      }),
    ],
  ];
  for (const [label, payload] of legacyPayloads) {
    it(`rebuilds a current-revision row stored as ${label}`, async () => {
      const first = await readList();
      await db.run(
        "UPDATE session_list_trace_projection SET payload = $2 WHERE session_id = $1",
        SESSION_ID,
        payload
      );
      const before = buildSeam.builds;

      assert.deepEqual(await readList(), first);

      assert.ok(buildSeam.builds > before);
      const afterRepair = buildSeam.builds;
      assert.deepEqual(await readList(), first);
      assert.equal(buildSeam.builds, afterRepair);
    });
  }

  it("keeps a linked branch current when only a sibling session changes", async () => {
    await insertBranchLink("pushed", "feature/pushed", {
      sessionId: SESSION_ID,
      method: "git_push",
      observedAt: "2026-09-21T11:02:00.000Z",
    });
    const unpushed = await insertBranchLink("unpushed", "feature/unpushed", {
      sessionId: SESSION_ID,
      method: "git_commit",
      observedAt: "2026-09-21T11:03:00.000Z",
    });
    await insertSqliteSession(db, SIBLING_ID, {
      status: SESSION_STATUS.INACTIVE,
    });
    const first = await readList();
    assert.equal(first[0]?.branch, "feature/pushed");
    const before = buildSeam.builds;

    await insertLink(
      SIBLING_ID,
      unpushed,
      "git_push",
      "2026-09-21T11:04:00.000Z"
    );
    const second = await readList();

    assert.equal(buildSeam.builds, before);
    assert.equal(second[0]?.branch, "feature/unpushed");
  });
});

const SIBLING_ID = "active-reuse-sibling";

async function insertTokenEvent(transportId: string, createdAt: string) {
  await db.run(
    `INSERT INTO token_events
       (session_id, transport_id, model, created_at, input_tokens,
        input_cost_usd_estimated)
     VALUES ($1, $2, 'gpt-reuse', $3, 1, 0.25)`,
    SESSION_ID,
    transportId,
    createdAt
  );
}

async function insertBranchLink(
  key: string,
  branchName: string,
  link: { sessionId: string; method: string; observedAt: string }
): Promise<string> {
  const artifactId = `artifact-${key}`;
  await db.run(
    `INSERT INTO artifacts
       (id, identity_key, kind, repo_full_name, branch_name, created_at, last_seen_at)
     VALUES ($1, $2, 'branch', 'closedloop-ai/closedloop-ai', $3, $4, $4)`,
    artifactId,
    `ik-${key}`,
    branchName,
    STARTED_AT
  );
  await insertLink(link.sessionId, artifactId, link.method, link.observedAt);
  return artifactId;
}

async function insertLink(
  sessionId: string,
  artifactId: string,
  method: string,
  observedAt: string
) {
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

async function readList() {
  const response = await readAgentDashboardSessionList(
    db,
    {} as AgentDashboardDesignSystemRuntimeOptions,
    { ids: [SESSION_ID], quality: "all", limit: 10, offset: 0 }
  );
  return response.items;
}

async function clearProjections(): Promise<void> {
  await db.run("DELETE FROM session_list_trace_projection");
}

async function currentProjectionCount(): Promise<number> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    Array<{ count: number | bigint }>
  >(
    "SELECT COUNT(*) AS count FROM session_list_trace_projection WHERE revision = $1",
    SESSION_LIST_TRACE_PROJECTION_REVISION
  );
  return Number(rows[0]?.count ?? 0);
}
