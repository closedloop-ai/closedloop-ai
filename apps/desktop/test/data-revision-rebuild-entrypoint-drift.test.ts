import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { runDataRevisionRebuild } from "../src/main/collectors/engine/data-revision-rebuild.js";
import { openTestDb } from "./agent-db-test-utils.js";
import {
  fakeCollector,
  makePopulatedSession as makeSession,
} from "./normalized-session-test-utils.js";

const DEFAULT_CLASSIFICATION_LINE = /INTERACTIVE by default/;
const DRIFTED_ENTRYPOINT = "iss7260-rebuild-only-harness";
const SID = "iss7260-rebuild-drift";
const RECOGNIZED_SID = "iss7260-rebuild-known";

async function rebuildAndCollectLines(
  sessionId: string,
  entrypoint: string
): Promise<{ lines: string[]; rebuilt: number }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss7260-rebuild-"));
  const db = await openTestDb(dir);
  try {
    const session = makeSession({ sessionId, entrypoint });
    await db.importer.importSession(session, "claude");
    await db.run(
      "UPDATE sessions SET data_revision = 1, status = 'inactive' WHERE id = $1",
      sessionId
    );

    const lines: string[] = [];
    const result = await runDataRevisionRebuild({
      collectors: [
        fakeCollector("claude", {
          sources: [`/fake/${sessionId}.jsonl`],
          parse: () => Promise.resolve([session]),
          sessionIdForSource: () => sessionId,
        }),
      ],
      db,
      log: (message) => lines.push(message),
    });
    return { lines, rebuilt: result.rebuilt };
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}

test("ISS-7260: the DATA_REVISION rebuild reports an unrecognized entrypoint", async () => {
  const { lines, rebuilt } = await rebuildAndCollectLines(
    SID,
    DRIFTED_ENTRYPOINT
  );
  assert.equal(rebuilt, 1, "precondition: the session was rebuilt");
  const reported = lines.filter((line) => line.includes(DRIFTED_ENTRYPOINT));
  assert.equal(
    reported.length,
    1,
    `expected one drift line from the rebuild, got ${JSON.stringify(lines)}`
  );
  assert.match(reported[0], DEFAULT_CLASSIFICATION_LINE);
});

test("ISS-7260: the rebuild stays silent for a recognized entrypoint", async () => {
  const { lines, rebuilt } = await rebuildAndCollectLines(
    RECOGNIZED_SID,
    "cli"
  );
  assert.equal(rebuilt, 1, "precondition: the session was rebuilt");
  assert.deepEqual(
    lines.filter((line) => DEFAULT_CLASSIFICATION_LINE.test(line)),
    []
  );
});
