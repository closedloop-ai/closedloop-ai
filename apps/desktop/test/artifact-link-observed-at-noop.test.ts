import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, test } from "vitest";
import { runDataRevisionRebuild } from "../src/main/collectors/engine/data-revision-rebuild.js";
import { effectiveDataRevision } from "../src/main/collectors/engine/effective-data-revision.js";
import { openTestDb } from "./agent-db-test-utils.js";
import {
  fakeCollector,
  makePopulatedSession,
} from "./normalized-session-test-utils.js";

const IMPORT_CLOCK = "2026-06-07T12:00:00.000Z";
const REBUILD_CLOCK = "2026-06-08T09:30:00.000Z";
const SESSION_ENDED_AT = "2026-06-07T11:00:00.000Z";
const STALE_WATERMARK = "2026-06-07T11:30:00.000Z";
const SESSION_ID = "iss5148-observed-at";

type RebuildOutcome = {
  rebuilt: number;
  changedSessionIds: string[];
  updatedAt: string;
  dataRevision: number;
};

async function importThenRebuildWithAdvancedClock(
  dir: string,
  gitBranch: string | null,
  rebuiltGitBranch: string | null = gitBranch
): Promise<RebuildOutcome> {
  let clock = IMPORT_CLOCK;
  const db = await openTestDb(dir, { now: () => clock });
  try {
    const build = (branch: string | null) =>
      makePopulatedSession({
        sessionId: SESSION_ID,
        endedAt: SESSION_ENDED_AT,
        gitBranch: branch,
      });
    await db.importer.importSession(build(gitBranch), "claude");
    await db.run(
      "UPDATE sessions SET data_revision = 0, status = 'inactive', updated_at = $1 WHERE id = $2",
      STALE_WATERMARK,
      SESSION_ID
    );

    clock = REBUILD_CLOCK;
    const summary = await runDataRevisionRebuild({
      collectors: [
        fakeCollector("claude", {
          sources: [`/fake/${SESSION_ID}.jsonl`],
          sessionIdForSource: () => SESSION_ID,
          parse: () => Promise.resolve([build(rebuiltGitBranch)]),
        }),
      ],
      db,
    });
    const [row] = await db.prisma.client.$queryRawUnsafe<
      { updated_at: string; data_revision: number }[]
    >(
      "SELECT updated_at, data_revision FROM sessions WHERE id = $1",
      SESSION_ID
    );
    return {
      rebuilt: summary.rebuilt,
      changedSessionIds: summary.changedSessionIds,
      updatedAt: row.updated_at,
      dataRevision: row.data_revision,
    };
  } finally {
    await db.close();
  }
}

describe("ISS-5148: artifact-link observed_at must not churn the rebuild change-gate", () => {
  test("a branch-carrying session re-derived under an ADVANCED import clock is still a true sync no-op", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss5148-branch-"));
    try {
      const result = await importThenRebuildWithAdvancedClock(dir, "main");
      assert.equal(result.rebuilt, 1, "the session was actually rebuilt");
      assert.equal(
        result.dataRevision,
        effectiveDataRevision(),
        "data_revision healed so the row is not re-rebuilt next boot"
      );
      assert.deepEqual(
        result.changedSessionIds,
        [],
        "unchanged source data must not enqueue the session for cloud re-sync"
      );
      assert.equal(
        result.updatedAt,
        STALE_WATERMARK,
        "updated_at must NOT be bumped by a byte-identical re-derivation"
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the no-op also holds for a branchless session (control: no scan-time branch link)", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss5148-nobranch-"));
    try {
      const result = await importThenRebuildWithAdvancedClock(dir, null);
      assert.equal(result.rebuilt, 1);
      assert.equal(result.dataRevision, effectiveDataRevision());
      assert.deepEqual(result.changedSessionIds, []);
      assert.equal(result.updatedAt, STALE_WATERMARK);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a genuine content change is still detected under the same advanced clock", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss5148-changed-"));
    try {
      const result = await importThenRebuildWithAdvancedClock(
        dir,
        "main",
        "feat/iss-5148"
      );
      assert.equal(result.rebuilt, 1);
      assert.deepEqual(
        result.changedSessionIds,
        [SESSION_ID],
        "a re-derived artifact link must still enqueue the session for re-sync"
      );
      assert.equal(
        result.updatedAt,
        REBUILD_CLOCK,
        "a genuine change advances the sync watermark to the rebuild clock"
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
