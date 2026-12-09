import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ArtifactRefMethod } from "@repo/api/src/types/session-artifact-link";
import { describe, test } from "vitest";
import { runDataRevisionRebuild } from "../src/main/collectors/engine/data-revision-rebuild.js";
import { openTestDb } from "./agent-db-test-utils.js";
import {
  fakeCollector,
  makePopulatedSession,
} from "./normalized-session-test-utils.js";

const IMPORT_CLOCK = "2026-06-07T12:00:00.000Z";
const REBUILD_CLOCK = "2026-06-08T09:30:00.000Z";
const SESSION_ENDED_AT = "2026-06-07T11:00:00.000Z";
const STALE_WATERMARK = "2026-06-07T11:30:00.000Z";
const LEGACY_IMPORT_CLOCK_OBSERVED_AT = "2026-05-01T03:14:15.000Z";
const SESSION_ID = "iss5236-observed-at-resync";
const GIT_BRANCH = "main";

type RebuildOutcome = {
  rebuilt: number;
  changedSessionIds: string[];
  updatedAt: string;
  observedAts: string[];
  launchMetadataRows: number;
};

async function importThenRebuildWithLegacyLinks(
  dir: string,
  mutateStoredLinks: (
    run: (sql: string, ...args: unknown[]) => Promise<unknown>
  ) => Promise<void>
): Promise<RebuildOutcome> {
  let clock = IMPORT_CLOCK;
  const db = await openTestDb(dir, { now: () => clock });
  try {
    const build = () =>
      makePopulatedSession({
        sessionId: SESSION_ID,
        endedAt: SESSION_ENDED_AT,
        gitBranch: GIT_BRANCH,
      });
    await db.importer.importSession(build(), "claude");
    await mutateStoredLinks((sql, ...args) => db.run(sql, ...args));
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
          parse: () => Promise.resolve([build()]),
        }),
      ],
      db,
    });
    const [row] = await db.prisma.client.$queryRawUnsafe<
      { updated_at: string }[]
    >("SELECT updated_at FROM sessions WHERE id = $1", SESSION_ID);
    const linkRows = await db.prisma.client.$queryRawUnsafe<
      { observed_at: string; method: string }[]
    >(
      "SELECT observed_at, method FROM session_artifact_links WHERE session_id = $1",
      SESSION_ID
    );
    return {
      rebuilt: summary.rebuilt,
      changedSessionIds: summary.changedSessionIds,
      updatedAt: row.updated_at,
      observedAts: linkRows.map((r) => r.observed_at),
      launchMetadataRows: linkRows.filter(
        (r) => r.method === ArtifactRefMethod.LaunchMetadata
      ).length,
    };
  } finally {
    await db.close();
  }
}

describe("ISS-5236: a corrected observed_at must reach the cloud", () => {
  test("a legacy import-clock link re-enqueues the session for cloud re-sync", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss5236-resync-"));
    try {
      const result = await importThenRebuildWithLegacyLinks(
        dir,
        async (run) => {
          await run(
            "UPDATE session_artifact_links SET observed_at = $1 WHERE session_id = $2",
            LEGACY_IMPORT_CLOCK_OBSERVED_AT,
            SESSION_ID
          );
        }
      );

      assert.equal(result.rebuilt, 1, "the session was actually rebuilt");
      assert.ok(
        result.observedAts.length > 0,
        "the fixture must actually carry artifact links"
      );
      assert.ok(
        !result.observedAts.includes(LEGACY_IMPORT_CLOCK_OBSERVED_AT),
        "the rebuild must re-stamp the legacy import-clock instant off the source"
      );
      assert.deepEqual(
        result.changedSessionIds,
        [SESSION_ID],
        "an observed_at-only correction must enqueue the session for re-sync"
      );
      assert.equal(
        result.updatedAt,
        REBUILD_CLOCK,
        "the sync watermark must advance past the preserved cursor"
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a launch_metadata row the transcript re-derives is taken over in place by the rebuild", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss5236-launchmeta-"));
    try {
      const result = await importThenRebuildWithLegacyLinks(
        dir,
        async (run) => {
          await run(
            "UPDATE session_artifact_links SET method = $1, observed_at = $2 WHERE session_id = $3",
            ArtifactRefMethod.LaunchMetadata,
            LEGACY_IMPORT_CLOCK_OBSERVED_AT,
            SESSION_ID
          );
        }
      );

      assert.equal(result.rebuilt, 1);
      assert.equal(
        result.launchMetadataRows,
        0,
        "a re-derived ref must take the launch_metadata row over in place"
      );
      assert.ok(
        !result.observedAts.includes(LEGACY_IMPORT_CLOCK_OBSERVED_AT),
        "no re-derived link may keep the legacy import-clock instant"
      );
      assert.deepEqual(
        result.changedSessionIds,
        [SESSION_ID],
        "re-deriving it must enqueue the session for re-sync"
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
