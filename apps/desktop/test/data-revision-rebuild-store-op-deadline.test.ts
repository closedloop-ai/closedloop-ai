import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Harness } from "@repo/lib/harness/types";
import { afterEach, beforeEach, test } from "vitest";
import { dataRevisionFor } from "../src/main/collectors/engine/data-revision.js";
import {
  type DataRevisionRebuildDatabase,
  runDataRevisionRebuild,
} from "../src/main/collectors/engine/data-revision-rebuild.js";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import { createPostBootMaintenance } from "../src/main/dashboard/post-boot-maintenance.js";
import { rebuildError } from "../src/main/database/db-host/db-host-error-rebuild.js";
import {
  DbHostResponseKind,
  serializeDbHostError,
} from "../src/main/database/db-host/db-host-protocol.js";
import { STORE_INVOKE_DEADLINE_MS } from "../src/main/database/db-host/db-store-deadlines.js";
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
import { DbStoreOpDeadlineError } from "../src/shared/db-store-op-deadline-error.js";
import { openTestDb } from "./agent-db-test-utils.js";
import {
  fakeCollector,
  makePopulatedSession,
} from "./normalized-session-test-utils.js";

const NOW = "2026-06-08T12:00:00.000Z";
const STARTED_AT = "2026-06-07T10:00:00.000Z";
const STALE_REVISION = 109;
const BEFORE_ID = "iss-14572-before";
const DEADLINE_ID = "iss-14572-deadline";
const AFTER_ID = "iss-14572-after";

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

test("ISS-14572: the pass completes and owners derive when one session's rebuild misses its store-op deadline", async () => {
  const { db, sessions } = await storeWithStaleSessions();
  const logs: string[] = [];

  await createPostBootMaintenance({
    agentDatabase: deadlineOnOneSession(db) as unknown as DbHostAgentDatabase,
    getCollectors: () => [codexCollector(sessions)],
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
    [],
    "one session's deadline must not fail the pass"
  );
  assert.equal(
    attributionOwnersDerived(),
    true,
    "a completed pass derives owners in the same process"
  );
});

test("ISS-14572: a session that misses its store-op deadline stays retryable and the sessions after it still rebuild", async () => {
  const { db, sessions } = await storeWithStaleSessions();

  const summary = await runDataRevisionRebuild({
    collectors: [codexCollector(sessions)],
    db: deadlineOnOneSession(db),
    parsePolicy: PARSE_POLICY_ATTRIBUTION,
    useStoredComponentInvocationRebuild: true,
  });

  assert.equal(summary.rebuilt, 2);
  assert.equal(summary.errors, 1);
  const current = dataRevisionFor(PARSE_POLICY_ATTRIBUTION);
  assert.deepEqual(await revisions(db), {
    [AFTER_ID]: current,
    [BEFORE_ID]: current,
    [DEADLINE_ID]: STALE_REVISION,
  });
});

async function storeWithStaleSessions(): Promise<{
  db: SqliteAgentDatabase;
  sessions: NormalizedSession[];
}> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss-14572-deadline-"));
  const db = await openTestDb(dir, { now: () => NOW });
  cleanups.push(async () => {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  });
  const sessions = [
    makePopulatedSession({ sessionId: BEFORE_ID, startedAt: STARTED_AT }),
    makePopulatedSession({ sessionId: DEADLINE_ID, startedAt: STARTED_AT }),
    makePopulatedSession({ sessionId: AFTER_ID, startedAt: STARTED_AT }),
  ];
  for (const session of sessions) {
    await db.importer.importSession(session, Harness.Codex);
  }
  await db.run("UPDATE sessions SET data_revision = $1", STALE_REVISION);
  return { db, sessions };
}

function deadlineOnOneSession(
  db: SqliteAgentDatabase
): DataRevisionRebuildDatabase & Pick<SqliteAgentDatabase, "sessions"> {
  return {
    listStaleRevisionSessions: (revision) =>
      db.listStaleRevisionSessions(revision),
    now: () => db.now(),
    claimProjectionCandidate: (id, revision) =>
      db.claimProjectionCandidate(id, revision),
    releaseProjectionCandidate: (id) => db.releaseProjectionCandidate(id),
    deleteSessionRow: (id) => db.deleteSessionRow(id),
    recomputeAnalyticsRollups: (ids) => db.recomputeAnalyticsRollups(ids),
    rebuildComponentInvocationsFromStoredRows: (id, revision, policy) =>
      db.rebuildComponentInvocationsFromStoredRows(id, revision, policy),
    rebuildSessionFromParse: (session, harness, revision, policy) =>
      session.sessionId === DEADLINE_ID
        ? Promise.reject(
            rebuildError({
              kind: DbHostResponseKind.Result,
              id: 1,
              ok: false,
              error: serializeDbHostError(
                new DbStoreOpDeadlineError(
                  "rebuildSessionFromParse",
                  STORE_INVOKE_DEADLINE_MS,
                  STORE_INVOKE_DEADLINE_MS
                )
              ),
            })
          )
        : db.rebuildSessionFromParse(session, harness, revision, policy),
    sessions: db.sessions,
  };
}

function codexCollector(sessions: readonly NormalizedSession[]) {
  const byId = new Map(sessions.map((session) => [session.sessionId, session]));
  const idOf = (source: string) => path.basename(source, ".jsonl");
  return fakeCollector(Harness.Codex, {
    sources: sessions.map((session) => `/codex/${session.sessionId}.jsonl`),
    sessionIdForSource: idOf,
    parse: (source) => {
      const session = byId.get(idOf(source));
      return Promise.resolve(session ? [session] : []);
    },
  });
}

async function revisions(
  db: SqliteAgentDatabase
): Promise<Record<string, number>> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    { id: string; data_revision: number }[]
  >("SELECT id, data_revision FROM sessions ORDER BY id");
  return Object.fromEntries(
    rows.map((row) => [row.id, Number(row.data_revision)])
  );
}
