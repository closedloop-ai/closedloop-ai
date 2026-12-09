import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { test } from "vitest";
import {
  Harness,
  type NormalizedSession,
} from "../src/main/collectors/types.js";
import type { SqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { openTestDb } from "./agent-db-test-utils.js";
import { makePopulatedSession } from "./normalized-session-test-utils.js";

const SESSION_ID = "iss8757-live-session";
const LIVE_FILE_MTIME_MS = Date.parse("2026-06-07T11:59:00.000Z");
const FIRST_IMPORT_AT = "2026-06-07T12:00:00.000Z";
const REIMPORT_AT = "2026-06-07T12:01:00.000Z";
const ENRICHED_IMPORT_AT = "2026-06-07T12:02:00.000Z";
const REPEAT_ENRICHED_IMPORT_AT = "2026-06-07T12:03:00.000Z";
const ENRICHED_WATERMARK = "2026-06-07T12:02:00.001Z";
const TOOL_USE_AT = "2026-06-07T10:01:00.000Z";
const TOOL_RESULT_AT = "2026-06-07T10:01:04.000Z";
const TOOL_OUTPUT = "read 3 lines";
const SAME_LENGTH_TOOL_OUTPUT = "read 4 lines";

function sessionWithPendingToolResult(): NormalizedSession {
  return makePopulatedSession({
    sessionId: SESSION_ID,
    fileModifiedAt: LIVE_FILE_MTIME_MS,
    toolUses: [
      {
        name: "Read",
        timestamp: TOOL_USE_AT,
        id: "toolu_iss8757",
        input: { file_path: "/workspace/test/example.ts" },
      },
    ],
  });
}

function withObservedToolResult(
  session: NormalizedSession,
  output = TOOL_OUTPUT
): NormalizedSession {
  return {
    ...session,
    toolUses: [
      {
        ...session.toolUses![0],
        output,
        resultTimestamp: TOOL_RESULT_AT,
        isError: false,
      },
    ],
  };
}

type Db = SqliteAgentDatabase;

async function updatedAtOf(db: Db, sessionId: string): Promise<string> {
  const rows = await db.syncSource.listAllSessionCursorRows();
  const row = rows.find((candidate) => candidate.id === sessionId);
  return row?.updated_at ?? `<absent: ${sessionId}>`;
}

async function selectedSince(
  db: Db,
  watermark: string,
  observed: readonly string[]
): Promise<string[]> {
  const rows = await db.syncSource.listUpdatedSessionCursorRows(watermark, [
    ...observed,
  ]);
  return rows.map((row) => row.id);
}

async function toolEventData(db: Db, sessionId: string): Promise<string> {
  const rows = await db.events.getBySession(sessionId);
  const toolRows = rows.filter((row) => row.toolName === "Read");
  if (toolRows.length !== 1) {
    return `<${toolRows.length} Read rows, expected 1>`;
  }
  return toolRows[0].data ?? "";
}

async function eventCount(db: Db, sessionId: string): Promise<number> {
  return (await db.events.getBySession(sessionId)).length;
}

async function withDb(
  run: (db: Db, setClock: (at: string) => void) => Promise<void>,
  rowDigestSupportProbe?: () => Promise<boolean>
) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss8757-"));
  let clock = FIRST_IMPORT_AT;
  const db = await openTestDb(dir, {
    now: () => clock,
    ...(rowDigestSupportProbe ? { rowDigestSupportProbe } : {}),
  });
  try {
    await run(db, (at: string) => {
      clock = at;
    });
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}

test("ISS-8757: a tool result landing on a later parse advances the sync cursor", async () => {
  await withDb(async (db, setClock) => {
    const pending = sessionWithPendingToolResult();
    assert.equal(
      (await db.importer.importSession(pending, Harness.Claude)).skipped,
      false
    );
    assert.equal(await updatedAtOf(db, SESSION_ID), FIRST_IMPORT_AT);
    assert.equal(
      (await db.sessions.getById(SESSION_ID))?.status,
      SESSION_STATUS.ACTIVE,
      "precondition: the row must be ALREADY LIVE, not reactivated by the enrichment"
    );
    const eventsBefore = await eventCount(db, SESSION_ID);
    const dataBefore = await toolEventData(db, SESSION_ID);
    assert.equal(
      dataBefore.includes("toolu_iss8757"),
      true,
      "precondition: the ONE Read tool row was actually written and read back"
    );
    assert.equal(
      dataBefore.includes("tool_response"),
      false,
      "precondition: the pending tool call carries no result detail yet"
    );

    assert.deepEqual(
      await selectedSince(db, FIRST_IMPORT_AT, [SESSION_ID]),
      [],
      "nothing is owed to the cloud before the result lands"
    );

    setClock(ENRICHED_IMPORT_AT);
    const enriched = await db.importer.importSession(
      withObservedToolResult(pending),
      Harness.Claude
    );

    assert.equal(
      await eventCount(db, SESSION_ID),
      eventsBefore,
      "precondition: the enrichment is EQUAL-CARDINALITY — no row was added or removed"
    );
    const dataAfter = await toolEventData(db, SESSION_ID);
    assert.notEqual(
      dataAfter,
      dataBefore,
      "precondition: the row's synced `data` genuinely changed on disk"
    );
    assert.equal(
      dataAfter.includes(TOOL_RESULT_AT),
      true,
      "the enriched row must carry the tool_result timestamp"
    );

    assert.equal(
      enriched.skipped,
      false,
      "a durable change to a synced event column is not a skip"
    );
    assert.equal(
      enriched.reactivated,
      false,
      "the row was already live — this must not travel the reactivation path"
    );
    assert.equal(await updatedAtOf(db, SESSION_ID), ENRICHED_WATERMARK);
    assert.deepEqual(
      await selectedSince(db, FIRST_IMPORT_AT, [SESSION_ID]),
      [SESSION_ID],
      "the incremental scan must re-select the session after the result lands"
    );
  });
});

test("ISS-8757: an unchanged re-import is still a no-op and does not re-arm the cursor", async () => {
  await withDb(async (db, setClock) => {
    const pending = sessionWithPendingToolResult();
    await db.importer.importSession(pending, Harness.Claude);

    setClock(REIMPORT_AT);
    const reimported = await db.importer.importSession(pending, Harness.Claude);
    assert.equal(
      reimported.skipped,
      true,
      "byte-identical re-import is a skip"
    );
    assert.equal(
      await updatedAtOf(db, SESSION_ID),
      FIRST_IMPORT_AT,
      "an unchanged re-import must not move the watermark to the new clock"
    );

    setClock(ENRICHED_IMPORT_AT);
    const enrichedInput = withObservedToolResult(pending);
    await db.importer.importSession(enrichedInput, Harness.Claude);
    const afterEnrichment = await updatedAtOf(db, SESSION_ID);
    assert.equal(afterEnrichment, ENRICHED_WATERMARK);
    const eventsAfterEnrichment = await eventCount(db, SESSION_ID);
    const dataAfterEnrichment = await toolEventData(db, SESSION_ID);
    assert.equal(
      dataAfterEnrichment.includes(TOOL_RESULT_AT),
      true,
      "precondition: the enriched row was read back, so the equality below is not vacuous"
    );

    setClock(REPEAT_ENRICHED_IMPORT_AT);
    const repeated = await db.importer.importSession(
      enrichedInput,
      Harness.Claude
    );

    assert.equal(repeated.skipped, true, "the repeat writes nothing durable");
    assert.equal(
      await eventCount(db, SESSION_ID),
      eventsAfterEnrichment,
      "the repeat must not duplicate the enriched event"
    );
    assert.equal(
      await toolEventData(db, SESSION_ID),
      dataAfterEnrichment,
      "the repeat must re-derive byte-identical `data`"
    );
    assert.equal(
      await updatedAtOf(db, SESSION_ID),
      afterEnrichment,
      "the watermark must stay pinned to the enrichment, not advance to the repeat's clock"
    );
    assert.deepEqual(
      await selectedSince(db, afterEnrichment, [SESSION_ID]),
      [],
      "a settled session must not be re-selected — that is the update loop"
    );
  });
});

test("ISS-8876: portable fallback detects an equal-length event substitution", async () => {
  await withDb(
    async (db, setClock) => {
      const pending = sessionWithPendingToolResult();
      await db.importer.importSession(
        withObservedToolResult(pending),
        Harness.Claude
      );
      const eventsBefore = await eventCount(db, SESSION_ID);
      const dataBefore = await toolEventData(db, SESSION_ID);
      assert.equal(dataBefore.includes(TOOL_OUTPUT), true);

      setClock(ENRICHED_IMPORT_AT);
      const changed = await db.importer.importSession(
        withObservedToolResult(pending, SAME_LENGTH_TOOL_OUTPUT),
        Harness.Claude
      );
      const dataAfter = await toolEventData(db, SESSION_ID);

      assert.equal(await eventCount(db, SESSION_ID), eventsBefore);
      assert.equal(dataAfter.length, dataBefore.length);
      assert.notEqual(dataAfter, dataBefore);
      assert.equal(dataAfter.includes(SAME_LENGTH_TOOL_OUTPUT), true);
      assert.equal(changed.skipped, false);
      assert.equal(await updatedAtOf(db, SESSION_ID), ENRICHED_IMPORT_AT);
      assert.deepEqual(await selectedSince(db, FIRST_IMPORT_AT, [SESSION_ID]), [
        SESSION_ID,
      ]);
    },
    async () => false
  );
});
