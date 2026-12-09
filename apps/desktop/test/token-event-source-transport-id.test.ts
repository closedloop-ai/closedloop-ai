import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  type TokenSourceIdentity,
  TokenSourceIdentityAvailability,
} from "@repo/api/src/types/token-cost-provenance";
import { afterEach, beforeEach, describe, test } from "vitest";
import {
  Harness,
  type NormalizedTokenRecord,
} from "../src/main/collectors/types.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  appendTokenEvents,
  replaceTokenEvents,
} from "../src/main/database/token-event-contract.js";
import { makeSession } from "./normalized-session-test-utils.js";

const NOW = "2026-11-09T21:00:00.000Z";
const SESSION_ID = "b8ec7dcf-fdbb-4e63-a0cc-8f36f5567cf5";
const SCHEME = "claude.transcript.entry.uuid";
const FIRST_TURN_AT = Date.parse("2026-10-19T19:45:13.000Z");

type Db = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

describe("token event ids from source identity (ISS-13933)", () => {
  let dir: string;
  let db: Db;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "token-event-source-id-"));
    db = await openSqliteAgentDatabase({
      dataDir: path.join(dir, "agent-dashboard.pgdata"),
      detectBillingMode: () => "api",
      now: () => NOW,
    });
    await db.importer.importSession(
      makeSession({
        sessionId: SESSION_ID,
        model: "claude-opus-4-5",
        startedAt: "2026-11-09T20:00:00.000Z",
        tokensByModel: {},
        tokenSeries: [],
      }),
      Harness.Claude
    );
  });

  afterEach(async () => {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  });

  test("a subagent tail keeps its ids when a clamped import dropped it and the parent grew", async () => {
    const tail = [
      record(10, { subagentId: "agent-a", sourceIdentity: available("s1") }),
      record(11, { subagentId: "agent-a", sourceIdentity: available("s2") }),
    ];
    const first = await replace([
      record(0, { sourceIdentity: available("p1") }),
      ...tail,
    ]);
    await replace([record(0, { sourceIdentity: available("p1") })]);

    const reimported = await replace([
      record(0, { sourceIdentity: available("p1") }),
      record(1, { sourceIdentity: available("p2") }),
      ...tail,
    ]);

    assert.deepEqual(reimported.slice(2), first.slice(1));
  });

  test("a record keeps its id when its source identity grows by an ordered extension", async () => {
    const [stored] = await replace([
      record(0, { sourceIdentity: available("s1") }),
    ]);
    await replace([]);

    const [grown] = await replace([
      record(0, { sourceIdentity: available("s1", "s1-continued") }),
    ]);

    assert.equal(grown, stored);
  });

  test("records sharing a source record id and usage get distinct ids", async () => {
    const twin = record(0, { sourceIdentity: available("s1") });

    const ids = await replace([twin, twin]);

    assert.equal(new Set(ids).size, 2);
  });

  test("a record without source identity keeps the id derived from its index", async () => {
    const ids = await replace([record(0), record(7)]);

    assert.deepEqual(ids, [
      "token-event-e125433cf255cff2bca06bef247e4dcf3824d374c69a59276ba70cf3e0ffb177",
      "token-event-bb2b34d4a311d6c5582874af1e8783ede2011e70a8aec1919b957c89976070e3",
    ]);
  });

  test("a live append keeps the stored id of a record re-presented at the high-water mark", async () => {
    const latest = record(0, { sourceIdentity: available("s1") });
    await replace([{ ...latest, transportId: "token-event-stored-earlier" }]);

    await db.prisma.write((tx) => appendTokenEvents(tx, SESSION_ID, [latest]));

    assert.deepEqual(await readTransportIds(), ["token-event-stored-earlier"]);
  });

  test("a live append lends a stored id only to the record with its source identity", async () => {
    const first = record(0, { sourceIdentity: available("s1") });
    const second = record(0, { sourceIdentity: available("s2") });
    await replace([
      { ...first, transportId: "token-event-b" },
      { ...second, transportId: "token-event-a" },
    ]);

    await db.prisma.write((tx) =>
      appendTokenEvents(tx, SESSION_ID, [first, second])
    );

    assert.deepEqual(await readTransportIds(), [
      "token-event-a",
      "token-event-b",
    ]);
  });

  async function replace(records: NormalizedTokenRecord[]): Promise<string[]> {
    const persisted = await db.prisma.write((tx) =>
      replaceTokenEvents(tx, SESSION_ID, records)
    );
    return persisted.map((event) => event.transportId);
  }

  async function readTransportIds(): Promise<string[]> {
    const rows = await db.prisma.client.$queryRawUnsafe<
      { transport_id: string }[]
    >(
      "SELECT transport_id FROM token_events WHERE session_id = $1 ORDER BY transport_id",
      SESSION_ID
    );
    return rows.map((row) => row.transport_id);
  }
});

function available(...entries: string[]): TokenSourceIdentity {
  return {
    availability: TokenSourceIdentityAvailability.Available,
    scheme: SCHEME,
    sourceRecordIds: entries.map((entry) => `${entry}-entry-uuid`),
  };
}

function record(
  second: number,
  overrides: Partial<NormalizedTokenRecord> = {}
): NormalizedTokenRecord {
  return {
    model: "claude-opus-4-5",
    input: 10,
    output: 5,
    cacheRead: 100,
    cacheWrite: 0,
    timestamp: new Date(FIRST_TURN_AT + second * 1000).toISOString(),
    ...overrides,
  };
}
