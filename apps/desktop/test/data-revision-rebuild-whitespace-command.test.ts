import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Harness } from "@repo/lib/harness/types";
import { afterEach, beforeEach, test } from "vitest";
import { dataRevisionFor } from "../src/main/collectors/engine/data-revision.js";
import { currentSessionProjectionRevision } from "../src/main/collectors/engine/session-projection-gate.js";
import { createPostBootMaintenance } from "../src/main/dashboard/post-boot-maintenance.js";
import type {
  DbHostAgentDatabase,
  SqliteAgentDatabase,
} from "../src/main/database/sqlite.js";
import {
  attributionOwnersDerived,
  noteParsePolicyFlipForOwners,
} from "../src/main/parse-policy/attribution-owners-derived.js";
import { setEffectiveParsePolicy } from "../src/main/parse-policy/effective-parse-policy.js";
import {
  PARSE_POLICY_ATTRIBUTION,
  PARSE_POLICY_BASE,
} from "../src/main/parse-policy/parse-policy.js";
import { openTestDb } from "./agent-db-test-utils.js";
import { fakeCollector } from "./normalized-session-test-utils.js";
import { measuredRebuildSession } from "./support/measured-rebuild-session.js";

const NOW = "2026-06-08T12:00:00.000Z";
const STARTED_AT = "2026-06-07T10:00:00.000Z";
const SESSION_ID = "iss-14572-whitespace-command";
const STALE_REVISION = 109;

const cleanups: (() => Promise<void>)[] = [];

beforeEach(() => {
  setEffectiveParsePolicy(PARSE_POLICY_ATTRIBUTION);
  noteParsePolicyFlipForOwners();
});

afterEach(async () => {
  setEffectiveParsePolicy(PARSE_POLICY_BASE);
  for (const cleanup of cleanups.splice(0)) {
    await cleanup();
  }
});

test("ISS-14572: a session with a measured-shape whitespace command rebuilds and commits", async () => {
  const db = await openStore();
  const revision = currentSessionProjectionRevision(PARSE_POLICY_ATTRIBUTION);

  const result = await db.rebuildSessionFromParse(
    measuredRebuildSession(SESSION_ID, STARTED_AT),
    Harness.Codex,
    revision,
    PARSE_POLICY_ATTRIBUTION
  );

  assert.deepEqual(result, {
    rebuilt: true,
    activeRace: false,
    needsResync: true,
  });
  const rows = await db.prisma.client.$queryRawUnsafe<
    { projection_known_good_revision: string | null }[]
  >(
    "SELECT projection_known_good_revision FROM sessions WHERE id = $1",
    SESSION_ID
  );
  assert.equal(
    rows[0]?.projection_known_good_revision,
    revision,
    "the known-good stamp is written last in the same transaction"
  );
});

test("ISS-14572: a pass over a store holding that session completes and derives owners", async () => {
  const db = await openStore();
  await db.run(
    `INSERT INTO sessions (id, status, harness, started_at, updated_at, last_activity_at, data_revision)
     VALUES ($1, 'inactive', $2, $3, $3, $3, $4)`,
    SESSION_ID,
    Harness.Codex,
    STARTED_AT,
    STALE_REVISION
  );
  const session = measuredRebuildSession(SESSION_ID, STARTED_AT);
  const logs: string[] = [];

  await createPostBootMaintenance({
    agentDatabase: db as unknown as DbHostAgentDatabase,
    getCollectors: () => [
      fakeCollector(Harness.Codex, {
        sources: [`/codex/${SESSION_ID}.jsonl`],
        sessionIdForSource: () => SESSION_ID,
        parse: () => Promise.resolve([session]),
      }),
    ],
    getHistoricalParseRunner: () => null,
    invokeStoreOp: () => Promise.resolve(null),
    getWindow: () => null,
    log: (message) => logs.push(message),
    isMaintenanceActive: () => true,
    setMaintenancePhase: () => undefined,
    isDbHostUnderMemoryPressure: () => false,
    cooperativeDelay: () => Promise.resolve(),
    resolveComputeTargetId: () => null,
  }).runPostBootMaintenance(1);

  assert.deepEqual(
    logs.filter((line) => line.startsWith("data-revision rebuild failed")),
    []
  );
  const rows = await db.prisma.client.$queryRawUnsafe<
    { data_revision: number }[]
  >("SELECT data_revision FROM sessions WHERE id = $1", SESSION_ID);
  assert.equal(
    Number(rows[0]?.data_revision),
    dataRevisionFor(PARSE_POLICY_ATTRIBUTION),
    "the session must be rebuilt, not left stale for the next pass"
  );
  assert.equal(
    attributionOwnersDerived(),
    true,
    "a completed pass derives owners in the same process"
  );
});

async function openStore(): Promise<SqliteAgentDatabase> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss-14572-whitespace-"));
  const db = await openTestDb(dir, { now: () => NOW });
  cleanups.push(async () => {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  });
  return db;
}
