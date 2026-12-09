import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  ArtifactRefMethod,
  ArtifactRefTargetKind,
} from "@repo/api/src/types/session-artifact-link";
import { describe, test } from "vitest";
import { createSessionAttributionResolverCache } from "../src/main/agent-sync/agent-session-attribution.js";
import { runDataRevisionRebuild } from "../src/main/collectors/engine/data-revision-rebuild.js";
import { openTestDb } from "./agent-db-test-utils.js";
import {
  fakeCollector,
  makePopulatedSession,
} from "./normalized-session-test-utils.js";

const IMPORT_CLOCK = "2026-06-07T12:00:00.000Z";
const REIMPORT_CLOCK = "2026-06-08T09:30:00.000Z";
const STALE_WATERMARK = "2026-06-07T11:30:00.000Z";
const SESSION_ID = "iss13749-launch-link";
const SLUG = "ISS-4242";
const SLUG_CWD = `/workspace/${SLUG}-launch`;
const SLUG_IN_CWD_METHOD = "slug_in_cwd";
const INPUT_RELATION = "input";

type TestDb = Awaited<ReturnType<typeof openTestDb>>;

function buildSession() {
  return makePopulatedSession({ sessionId: SESSION_ID, cwd: SLUG_CWD });
}

async function importWithLaunchLink(db: TestDb): Promise<number> {
  await db.importer.importSession(buildSession(), "claude");
  await db.run(
    `UPDATE session_artifact_links
        SET method = $1, relation = $2, id = id || ':launch'
      WHERE session_id = $3 AND method = $4`,
    ArtifactRefMethod.LaunchMetadata,
    INPUT_RELATION,
    SESSION_ID,
    SLUG_IN_CWD_METHOD
  );
  return await countLaunchLinks(db);
}

async function countLaunchLinks(db: TestDb): Promise<number> {
  const rows = await db.prisma.client.$queryRawUnsafe<{ method: string }[]>(
    "SELECT method FROM session_artifact_links WHERE session_id = $1 AND method = $2",
    SESSION_ID,
    ArtifactRefMethod.LaunchMetadata
  );
  return rows.length;
}

async function syncedLaunchRefs(db: TestDb) {
  const [session] = await db.syncSource.loadSyncedSessions(
    [SESSION_ID],
    createSessionAttributionResolverCache()
  );
  return (session?.artifactRefs ?? []).filter(
    (ref) =>
      ref.kind === ArtifactRefTargetKind.ClosedloopArtifact &&
      "method" in ref &&
      ref.method === ArtifactRefMethod.LaunchMetadata
  );
}

async function withDb(
  prefix: string,
  run: (db: TestDb, setClock: (value: string) => void) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  let clock = IMPORT_CLOCK;
  const db = await openTestDb(dir, { now: () => clock });
  try {
    await run(db, (value) => {
      clock = value;
    });
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}

describe("ISS-13749: kept launch_metadata links survive re-derivation", () => {
  test("a live re-import keeps the link and syncs it", async () => {
    await withDb("iss13749-reimport-", async (db, setClock) => {
      assert.equal(
        await importWithLaunchLink(db),
        1,
        "the fixture must start with exactly one launch_metadata link"
      );

      setClock(REIMPORT_CLOCK);
      await db.importer.importSession(
        { ...buildSession(), userMessages: 2 },
        "claude"
      );

      assert.equal(await countLaunchLinks(db), 1);
      const refs = await syncedLaunchRefs(db);
      assert.equal(refs.length, 1, "the kept link must reach the sync payload");
      assert.equal(refs[0] && "slug" in refs[0] ? refs[0].slug : null, SLUG);
    });
  });

  test("a DATA_REVISION rebuild keeps the link and syncs it", async () => {
    await withDb("iss13749-rebuild-", async (db, setClock) => {
      assert.equal(
        await importWithLaunchLink(db),
        1,
        "the fixture must start with exactly one launch_metadata link"
      );
      await db.run(
        "UPDATE sessions SET data_revision = 0, status = 'inactive', updated_at = $1 WHERE id = $2",
        STALE_WATERMARK,
        SESSION_ID
      );

      setClock(REIMPORT_CLOCK);
      const summary = await runDataRevisionRebuild({
        collectors: [
          fakeCollector("claude", {
            sources: [`/fake/${SESSION_ID}.jsonl`],
            sessionIdForSource: () => SESSION_ID,
            parse: () => Promise.resolve([buildSession()]),
          }),
        ],
        db,
      });

      assert.equal(summary.rebuilt, 1, "the session was actually rebuilt");
      assert.equal(await countLaunchLinks(db), 1);
      const refs = await syncedLaunchRefs(db);
      assert.equal(refs.length, 1, "the kept link must reach the sync payload");
    });
  });
});
