import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, test } from "vitest";
import { openTestDb } from "./agent-db-test-utils.js";
import { makePopulatedSession } from "./normalized-session-test-utils.js";

const SESSION_ID = "iss5182-terminal-end-advance";
const MAIN_AGENT_ID = `${SESSION_ID}-main`;
const STARTED_AT = "2026-06-07T10:00:00.000Z";
const FIRST_END = "2026-06-07T11:00:00.000Z";
const RESUMED_END = "2026-06-07T15:00:00.000Z";
const EARLIER_END = "2026-06-07T10:30:00.000Z";
const FIRST_IMPORT_CLOCK = "2026-06-07T11:05:00.000Z";
const SECOND_IMPORT_CLOCK = "2026-06-09T09:00:00.000Z";
const SECOND_IMPORT_WATERMARK = "2026-06-09T09:00:00.001Z";

type StoredEnds = {
  sessionEndedAt: string | null;
  sessionUpdatedAt: string;
  agentEndedAt: string | null;
};

async function importThenReimport(
  dir: string,
  secondEnd: string | null
): Promise<StoredEnds> {
  let clock = FIRST_IMPORT_CLOCK;
  const db = await openTestDb(dir, { now: () => clock });
  try {
    await db.importer.importSession(
      makePopulatedSession({
        endedAt: FIRST_END,
        sessionId: SESSION_ID,
        startedAt: STARTED_AT,
      }),
      "claude"
    );

    clock = SECOND_IMPORT_CLOCK;
    await db.importer.importSession(
      makePopulatedSession({
        endedAt: secondEnd,
        messageTimestamps: ["2026-06-07T10:00:30.000Z", RESUMED_END],
        sessionId: SESSION_ID,
        startedAt: STARTED_AT,
      }),
      "claude"
    );

    const [sessionRow] = await db.prisma.client.$queryRawUnsafe<
      { ended_at: string | null; updated_at: string }[]
    >("SELECT ended_at, updated_at FROM sessions WHERE id = $1", SESSION_ID);
    const [agentRow] = await db.prisma.client.$queryRawUnsafe<
      { ended_at: string | null }[]
    >("SELECT ended_at FROM agents WHERE id = $1", MAIN_AGENT_ID);
    return {
      agentEndedAt: agentRow?.ended_at ?? null,
      sessionEndedAt: sessionRow.ended_at,
      sessionUpdatedAt: sessionRow.updated_at,
    };
  } finally {
    await db.close();
  }
}

async function withTempDir(
  label: string,
  run: (dir: string) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), label));
  try {
    await run(dir);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
}

describe("ISS-5182: a terminal ended_at advances only from its own source", () => {
  test("a resumed transcript's later parsed end advances the frozen end and re-syncs", async () => {
    await withTempDir("iss5182-advance-", async (dir) => {
      const stored = await importThenReimport(dir, RESUMED_END);

      assert.equal(
        stored.sessionEndedAt,
        RESUMED_END,
        "the re-parsed end must replace the pre-resume one, not COALESCE away"
      );
      assert.equal(
        stored.agentEndedAt,
        RESUMED_END,
        "the main agent's own end must move with the session's"
      );
      assert.equal(
        stored.sessionUpdatedAt,
        SECOND_IMPORT_WATERMARK,
        "the sync watermark must advance so the corrected duration reaches the cloud"
      );
    });
  });

  test("later activity with no later parsed end leaves the frozen end alone", async () => {
    await withTempDir("iss5182-activity-only-", async (dir) => {
      const stored = await importThenReimport(dir, null);

      assert.equal(
        stored.sessionEndedAt,
        FIRST_END,
        "a bare later event is not evidence the run continued"
      );
      assert.equal(stored.agentEndedAt, FIRST_END);
    });
  });

  test("an earlier parsed end never back-dates the stored end", async () => {
    await withTempDir("iss5182-no-backdate-", async (dir) => {
      const stored = await importThenReimport(dir, EARLIER_END);

      assert.equal(
        stored.sessionEndedAt,
        FIRST_END,
        "the advance is strictly forward-only"
      );
      assert.equal(stored.agentEndedAt, FIRST_END);
    });
  });
});
