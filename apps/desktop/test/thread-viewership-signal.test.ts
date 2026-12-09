import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, test } from "vitest";
import { runDataRevisionRebuild } from "../src/main/collectors/engine/data-revision-rebuild.js";
import { buildSessionAutonomyInputFromTrace } from "../src/main/database/session-trace-autonomy-input.js";
import {
  recordThreadViewed,
  selectViewedSessionIds,
} from "../src/main/database/session-viewership-store.js";
import {
  isThreadViewershipSignalEnabled,
  setThreadViewershipSignalResolver,
} from "../src/main/session/thread-viewership-gate.js";
import { openTestDb } from "./agent-db-test-utils.js";
import {
  fakeCollector,
  makePopulatedSession,
} from "./normalized-session-test-utils.js";

const SESSION_ID = "iss7830-subagent-thread";
const FIRST_VIEW_AT = "2026-08-24T10:00:00.000Z";
const SECOND_VIEW_AT = "2026-08-24T18:30:00.000Z";
const STALE_WATERMARK = "2026-06-01T00:00:00.000Z";
const AHEAD_OF_VIEW = "2026-09-01T00:00:00.000Z";

const AGENT_SPAWNED_METADATA: Record<string, unknown> = {
  entrypoint: "cli",
  messages: [{ role: "human", timestamp: "2026-08-24T09:00:00.000Z" }],
  harnessLaunchAttribution: { threadSource: "subagent" },
};

const USER_STARTED_METADATA: Record<string, unknown> = {
  entrypoint: "cli",
  messages: [{ role: "human", timestamp: "2026-08-24T09:00:00.000Z" }],
  harnessLaunchAttribution: { threadSource: "user", promptSource: "typed" },
};

function classify(
  metadata: Record<string, unknown>,
  viewedByUser: boolean
): boolean {
  return buildSessionAutonomyInputFromTrace(metadata, [], [], viewedByUser)
    .headless;
}

afterEach(() => {
  setThreadViewershipSignalResolver(() => false);
});

describe("ISS-7830: viewership overrides the launch-time headless default", () => {
  test("an agent-spawned thread nobody opened classifies headless", () => {
    assert.equal(classify(AGENT_SPAWNED_METADATA, false), true);
  });

  test("the SAME agent-spawned thread, once opened, classifies attended", () => {
    assert.equal(classify(AGENT_SPAWNED_METADATA, true), false);
  });

  test("a thread a person started is attended whether or not it was opened", () => {
    assert.equal(classify(USER_STARTED_METADATA, false), false);
    assert.equal(classify(USER_STARTED_METADATA, true), false);
  });

  test("a session carrying no launch facet is unchanged in both directions", () => {
    const noFacet: Record<string, unknown> = { entrypoint: "cli" };
    assert.equal(classify(noFacet, false), false);
    assert.equal(classify(noFacet, true), false);
  });

  test("an SDK entrypoint stays headless even once opened", () => {
    const sdkLaunched: Record<string, unknown> = { entrypoint: "sdk-cli" };
    assert.equal(classify(sdkLaunched, true), true);
  });
});

describe("ISS-7830: the capture gate fails closed", () => {
  test("no registered resolver means the capture is off", () => {
    assert.equal(isThreadViewershipSignalEnabled(), false);
  });

  test("a resolver that throws is treated as off, not as an error", () => {
    setThreadViewershipSignalResolver(() => {
      throw new Error("settings store unavailable");
    });
    assert.equal(isThreadViewershipSignalEnabled(), false);
  });

  test("a registered resolver is what turns the capture on", () => {
    setThreadViewershipSignalResolver(() => true);
    assert.equal(isThreadViewershipSignalEnabled(), true);
  });
});

describe("ISS-7830: the recorded view is durable and monotonic", () => {
  test("a session this device holds no row for is refused, not thrown at", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss7830-orphan-"));
    const db = await openTestDb(dir);
    try {
      const recorded = await recordThreadViewed(
        db.prisma,
        "no-such-session",
        FIRST_VIEW_AT
      );
      assert.equal(recorded, false, "the caller is told nothing was recorded");
      const rows = await db.prisma.client.$queryRawUnsafe<{ one: number }[]>(
        "SELECT 1 AS one FROM session_viewership WHERE session_id = $1",
        "no-such-session"
      );
      assert.equal(rows.length, 0, "and no orphan row was written");
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a first view re-queues its session for cloud sync, and only the first", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss7830-requeue-"));
    const db = await openTestDb(dir);
    try {
      await db.importer.importSession(
        makePopulatedSession({ sessionId: SESSION_ID }),
        "claude"
      );
      await db.run(
        "UPDATE sessions SET updated_at = $1 WHERE id = $2",
        STALE_WATERMARK,
        SESSION_ID
      );

      assert.equal(
        await recordThreadViewed(db.prisma, SESSION_ID, FIRST_VIEW_AT),
        true
      );
      assert.equal(
        await readUpdatedAt(db, SESSION_ID),
        FIRST_VIEW_AT,
        "a first view moves the sync watermark, or the cloud keeps the stale classification forever"
      );

      assert.equal(
        await recordThreadViewed(db.prisma, SESSION_ID, SECOND_VIEW_AT),
        true,
        "a repeat view still reports the thread as on record"
      );
      assert.equal(
        await readUpdatedAt(db, SESSION_ID),
        FIRST_VIEW_AT,
        "and re-opening it does not bump the watermark again"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the re-queue never moves a live session's watermark backwards", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss7830-forward-"));
    const db = await openTestDb(dir);
    try {
      await db.importer.importSession(
        makePopulatedSession({ sessionId: SESSION_ID }),
        "claude"
      );
      await db.run(
        "UPDATE sessions SET updated_at = $1 WHERE id = $2",
        AHEAD_OF_VIEW,
        SESSION_ID
      );

      assert.equal(
        await recordThreadViewed(db.prisma, SESSION_ID, FIRST_VIEW_AT),
        true,
        "the view is still recorded"
      );
      assert.equal(
        await readUpdatedAt(db, SESSION_ID),
        AHEAD_OF_VIEW,
        "and the watermark is left where it was, never rewound"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a second view of the same thread cannot move the recorded instant", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss7830-monotonic-"));
    const db = await openTestDb(dir);
    try {
      await db.importer.importSession(
        makePopulatedSession({ sessionId: SESSION_ID }),
        "claude"
      );
      await recordThreadViewed(db.prisma, SESSION_ID, FIRST_VIEW_AT);
      await recordThreadViewed(db.prisma, SESSION_ID, SECOND_VIEW_AT);
      const [row] = await db.prisma.client.$queryRawUnsafe<
        { first_viewed_at: string }[]
      >(
        "SELECT first_viewed_at FROM session_viewership WHERE session_id = $1",
        SESSION_ID
      );
      assert.equal(
        row.first_viewed_at,
        FIRST_VIEW_AT,
        "the FIRST view is the one kept — a later write must not overwrite it"
      );
      const viewed = await db.prisma.read((reader) =>
        selectViewedSessionIds(reader, [SESSION_ID])
      );
      assert.equal(viewed.has(SESSION_ID), true);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("an unviewed session is reported unviewed", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss7830-unviewed-"));
    const db = await openTestDb(dir);
    try {
      await db.importer.importSession(
        makePopulatedSession({ sessionId: SESSION_ID }),
        "claude"
      );
      const viewed = await db.prisma.read((reader) =>
        selectViewedSessionIds(reader, [SESSION_ID])
      );
      assert.equal(viewed.has(SESSION_ID), false);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the view survives a DATA_REVISION rebuild of the same session", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss7830-rebuild-"));
    const db = await openTestDb(dir);
    try {
      const build = () => makePopulatedSession({ sessionId: SESSION_ID });
      await db.importer.importSession(build(), "claude");
      await recordThreadViewed(db.prisma, SESSION_ID, FIRST_VIEW_AT);
      await db.run(
        "UPDATE sessions SET data_revision = 0, status = 'inactive' WHERE id = $1",
        SESSION_ID
      );
      const summary = await runDataRevisionRebuild({
        collectors: [
          fakeCollector("claude", {
            sources: [`/fake/${SESSION_ID}.jsonl`],
            sessionIdForSource: () => SESSION_ID,
            parse: () => Promise.resolve([build()]),
          }),
        ],
        db,
      });
      assert.equal(summary.rebuilt, 1, "the session was actually re-imported");
      const viewed = await db.prisma.read((reader) =>
        selectViewedSessionIds(reader, [SESSION_ID])
      );
      assert.equal(
        viewed.has(SESSION_ID),
        true,
        "a rebuild recomputes the classification, so erasing its input here would silently reclassify every opened thread"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

async function readUpdatedAt(
  db: Awaited<ReturnType<typeof openTestDb>>,
  sessionId: string
): Promise<string> {
  const [row] = await db.prisma.client.$queryRawUnsafe<
    { updated_at: string }[]
  >("SELECT updated_at FROM sessions WHERE id = $1", sessionId);
  return row.updated_at;
}
