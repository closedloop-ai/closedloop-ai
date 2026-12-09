import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { AgentComponentInvocationSyncRejectReason } from "@repo/api/src/types/agent-component-invocation";
import { describe, test } from "vitest";
import {
  AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
  AgentComponentInvocationSyncLocalError,
  buildAgentComponentInvocationSyncSourceKey,
} from "../src/main/agent-sync/agent-component-invocation-sync-constants.js";
import {
  classifySessionMissingRetryHorizon,
  SESSION_MISSING_MAX_RETRY_AGE_MS,
  SessionMissingRetryHorizon,
} from "../src/main/agent-sync/invocation-sync-rejection-policy.js";
import {
  INVOCATION_SYNC_VALIDATION_REDRIVE_REVISION,
  INVOCATION_SYNC_VALIDATION_REDRIVE_SESSION_ID,
  REDRIVE_SESSION_PAGE,
  redriveValidationFailedInvocationParts,
} from "../src/main/database/invocation-sync-validation-redrive.js";
import { OutboxStatus } from "../src/shared/sync-lane-contract.js";
import {
  type Db,
  makeInvocationSyncDir,
  NOW,
  openDb,
  SKILL_CONTENT_V1,
  skillSession,
} from "./helpers/invocation-sync-fixtures.js";

const EXHAUSTED_ATTEMPTS = 5;

const REDRIVE_TALLY = /invocation sync validation re-drive \(ISS-6909\)/;

type DeliveryRow = {
  external_generation_id: string;
  part_index: number;
  status: string;
  attempt_count: number;
  last_error: string | null;
  created_at: string;
};

function readDeliveryRows(
  db: Db,
  sourceKey: string,
  sessionId: string
): Promise<DeliveryRow[]> {
  return db.prisma.client.$queryRawUnsafe<DeliveryRow[]>(
    `SELECT external_generation_id, part_index, status, attempt_count,
            last_error, created_at
       FROM agent_component_invocation_sync_outbox
      WHERE source_key = $1 AND external_session_id = $2
      ORDER BY part_index ASC`,
    sourceKey,
    sessionId
  );
}

function readAllCreatedAt(
  db: Db
): Promise<{ source_key: string; part_index: number; created_at: string }[]> {
  return db.prisma.client.$queryRawUnsafe(
    `SELECT source_key, part_index, created_at
       FROM agent_component_invocation_sync_outbox
      ORDER BY source_key ASC, external_session_id ASC, part_index ASC`
  );
}

async function strandSession(
  db: Db,
  sourceKey: string,
  sessionId: string,
  cause: string
): Promise<string> {
  const load = db.syncSource.loadReadyInvocationSyncParts;
  const deadLetter = db.syncSource.deadLetterInvocationSyncPart;
  if (!(load && deadLetter)) {
    throw new Error("the sync source is missing its invocation outbox methods");
  }
  const ready = await load(sourceKey, NOW, 100);
  const parts = ready.filter(
    (entry) => entry.part.externalSessionId === sessionId
  );
  if (parts.length === 0) {
    throw new Error(`no ready parts for ${sessionId}`);
  }
  for (const entry of parts) {
    const parked = await deadLetter(sourceKey, entry.part, {
      attemptCount: EXHAUSTED_ATTEMPTS,
      permanentAttemptCount: EXHAUSTED_ATTEMPTS,
      error: cause,
    });
    if (!parked) {
      throw new Error(`could not park part ${entry.part.partIndex}`);
    }
  }
  const strandedCreatedAt = new Date(
    Date.now() - SESSION_MISSING_MAX_RETRY_AGE_MS - 60_000
  ).toISOString();
  await db.prisma.write((client) =>
    client.$executeRawUnsafe(
      `UPDATE agent_component_invocation_sync_outbox
        SET created_at = $3
      WHERE source_key = $1 AND external_session_id = $2`,
      sourceKey,
      sessionId,
      strandedCreatedAt
    )
  );
  return strandedCreatedAt;
}

function addSiblingPartWithCause(
  db: Db,
  sourceKey: string,
  sessionId: string,
  cause: string
): Promise<unknown> {
  return db.prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO agent_component_invocation_sync_outbox
           (source_key, external_session_id, external_generation_id, part_index,
            part_count, part_hash, source_updated_at, data_revision,
            source_sequence, payload, status, attempt_count, next_attempt_at,
            last_error, created_at, updated_at)
         SELECT source_key, external_session_id, external_generation_id,
                part_index + 1, part_count, part_hash, source_updated_at,
                data_revision, source_sequence, payload, status, attempt_count,
                next_attempt_at, $3, created_at, updated_at
           FROM agent_component_invocation_sync_outbox
          WHERE source_key = $1 AND external_session_id = $2`,
      sourceKey,
      sessionId,
      cause
    )
  );
}

async function resetRedriveSentinel(db: Db): Promise<void> {
  await db.prisma.write((client) =>
    client.$executeRawUnsafe(
      `DELETE FROM agent_component_invocation_sync_cursors
      WHERE source_key = $1 AND external_session_id = $2`,
      AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
      INVOCATION_SYNC_VALIDATION_REDRIVE_SESSION_ID
    )
  );
}

describe("ISS-6909 validation_failed re-drive", () => {
  test("an empty page writes the completion sentinel and later runs no-op", async () => {
    const dir = await makeInvocationSyncDir("aci-redrive-empty-");
    const db = await openDb(dir);
    try {
      assert.deepEqual(
        await redriveValidationFailedInvocationParts(db.prisma),
        { redrivenSessions: 0, skippedMixedSessions: 0 }
      );
      const sentinel = await db.prisma.client.$queryRawUnsafe<
        { external_generation_id: string; source_sequence: unknown }[]
      >(
        `SELECT external_generation_id, source_sequence
           FROM agent_component_invocation_sync_cursors
          WHERE source_key = $1 AND external_session_id = $2`,
        AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
        INVOCATION_SYNC_VALIDATION_REDRIVE_SESSION_ID
      );
      assert.equal(sentinel.length, 1);
      assert.equal(sentinel[0]?.external_generation_id, "");
      assert.equal(
        Number(sentinel[0]?.source_sequence),
        INVOCATION_SYNC_VALIDATION_REDRIVE_REVISION
      );
      assert.equal(
        await redriveValidationFailedInvocationParts(db.prisma),
        null
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a malformed persisted source sequence re-arms the pass", async () => {
    const dir = await makeInvocationSyncDir("aci-redrive-sentinel-");
    const db = await openDb(dir);
    try {
      await db.prisma.write((client) =>
        client.$executeRawUnsafe(
          `INSERT INTO agent_component_invocation_sync_cursors
             (source_key, external_session_id, external_generation_id,
              source_sequence, updated_at)
           VALUES ($1, $2, $3, $4, $5)`,
          AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
          INVOCATION_SYNC_VALIDATION_REDRIVE_SESSION_ID,
          "stale-cursor",
          -1,
          NOW
        )
      );

      assert.deepEqual(
        await redriveValidationFailedInvocationParts(db.prisma),
        { redrivenSessions: 0, skippedMixedSessions: 0 }
      );
      const sentinel = await db.prisma.client.$queryRawUnsafe<
        { external_generation_id: string; source_sequence: unknown }[]
      >(
        `SELECT external_generation_id, source_sequence
           FROM agent_component_invocation_sync_cursors
          WHERE source_key = $1 AND external_session_id = $2`,
        AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
        INVOCATION_SYNC_VALIDATION_REDRIVE_SESSION_ID
      );
      assert.equal(sentinel[0]?.external_generation_id, "stale-cursor");
      assert.equal(
        Number(sentinel[0]?.source_sequence),
        INVOCATION_SYNC_VALIDATION_REDRIVE_REVISION
      );
      assert.equal(
        await redriveValidationFailedInvocationParts(db.prisma),
        null
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the re-driven row is INSIDE the session_missing horizon at the instant it is re-admitted", async () => {
    const dir = await makeInvocationSyncDir("aci-redrive-clock-");
    const db = await openDb(dir);
    try {
      await db.importer.importSession(
        skillSession("session-redrive", [SKILL_CONTENT_V1]),
        "claude"
      );
      const target = buildAgentComponentInvocationSyncSourceKey("target-clock");
      const prepare = db.syncSource.prepareInvocationSyncTarget;
      const load = db.syncSource.loadReadyInvocationSyncParts;
      assert.ok(prepare && load);

      await prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 10);
      const strandedCreatedAt = await strandSession(
        db,
        target,
        "session-redrive",
        AgentComponentInvocationSyncRejectReason.ValidationFailed
      );
      assert.equal(
        (await load(target, new Date().toISOString(), 10)).length,
        0,
        "a dead-lettered row must not be drainable before the re-drive"
      );
      await resetRedriveSentinel(db);

      const recoveryStartedAtMs = Date.now();
      await prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 10);

      const rows = await readDeliveryRows(db, target, "session-redrive");
      assert.ok(rows.length > 0, "the session must still have delivery rows");
      for (const row of rows) {
        assert.equal(row.status, OutboxStatus.Pending);
        assert.equal(
          Number(row.attempt_count),
          0,
          "a re-materialized row starts its bounded budget from scratch"
        );
        assert.equal(row.last_error, null);
      }
      assert.equal(
        classifySessionMissingRetryHorizon(
          strandedCreatedAt,
          recoveryStartedAtMs
        ),
        SessionMissingRetryHorizon.Outlived
      );
      for (const row of rows) {
        assert.equal(
          classifySessionMissingRetryHorizon(
            row.created_at,
            recoveryStartedAtMs
          ),
          SessionMissingRetryHorizon.Within,
          "the re-driven row must carry a horizon it can actually spend"
        );
        assert.notEqual(
          row.created_at,
          strandedCreatedAt,
          "the replacement is derived from the template, not the parked row"
        );
      }
      const ready = await load(target, new Date().toISOString(), 10);
      assert.deepEqual(
        ready.map((entry) => entry.part.externalSessionId),
        rows.map(() => "session-redrive")
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("every qualifying session is re-driven, across delivery queues", async () => {
    const dir = await makeInvocationSyncDir("aci-redrive-many-");
    const db = await openDb(dir);
    try {
      for (const sessionId of ["session-many-a", "session-many-b"]) {
        await db.importer.importSession(
          skillSession(sessionId, [SKILL_CONTENT_V1]),
          "claude"
        );
      }
      const targetOne = buildAgentComponentInvocationSyncSourceKey("many-one");
      const targetTwo = buildAgentComponentInvocationSyncSourceKey("many-two");
      const prepare = db.syncSource.prepareInvocationSyncTarget;
      assert.ok(prepare);
      for (const target of [targetOne, targetTwo]) {
        await prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 10);
      }
      const stranded: [string, string][] = [
        [targetOne, "session-many-a"],
        [targetOne, "session-many-b"],
        [targetTwo, "session-many-a"],
        [targetTwo, "session-many-b"],
      ];
      for (const [target, sessionId] of stranded) {
        await strandSession(
          db,
          target,
          sessionId,
          AgentComponentInvocationSyncRejectReason.ValidationFailed
        );
      }

      await resetRedriveSentinel(db);
      assert.deepEqual(
        await redriveValidationFailedInvocationParts(db.prisma),
        { redrivenSessions: stranded.length, skippedMixedSessions: 0 },
        "one pass owes every qualifying session, not just the first"
      );
      for (const target of [targetOne, targetTwo]) {
        await prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 10);
      }

      for (const [target, sessionId] of stranded) {
        const rows = await readDeliveryRows(db, target, sessionId);
        assert.ok(rows.length > 0, `${target}/${sessionId} lost its rows`);
        for (const row of rows) {
          assert.equal(
            row.status,
            OutboxStatus.Pending,
            `${target}/${sessionId} was not re-driven`
          );
        }
      }
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the pass pages over a population larger than one page, then completes", async () => {
    const dir = await makeInvocationSyncDir("aci-redrive-page-");
    const db = await openDb(dir);
    try {
      const target = buildAgentComponentInvocationSyncSourceKey("target-page");
      const overflow = REDRIVE_SESSION_PAGE + 1;
      await db.prisma.write((client) =>
        client.agentComponentInvocationSyncOutbox.createMany({
          data: Array.from({ length: overflow }, (_unused, index) => ({
            sourceKey: target,
            externalSessionId: `page-${String(index).padStart(4, "0")}`,
            externalGenerationId: "gen",
            partIndex: 0,
            partCount: 1,
            partHash: "hash",
            sourceUpdatedAt: NOW,
            dataRevision: 1,
            sourceSequence: 1,
            payload: {},
            status: OutboxStatus.DeadLettered,
            attemptCount: EXHAUSTED_ATTEMPTS,
            lastError:
              AgentComponentInvocationSyncRejectReason.ValidationFailed,
            createdAt: NOW,
            updatedAt: NOW,
          })),
        })
      );

      const firstPage = await redriveValidationFailedInvocationParts(db.prisma);
      assert.equal(
        firstPage?.redrivenSessions,
        REDRIVE_SESSION_PAGE,
        "one pass takes at most a page"
      );
      const secondPage = await redriveValidationFailedInvocationParts(
        db.prisma
      );
      assert.equal(
        secondPage?.redrivenSessions,
        overflow - REDRIVE_SESSION_PAGE,
        "the next pass resumes after the page boundary"
      );
      assert.equal(
        await redriveValidationFailedInvocationParts(db.prisma),
        null,
        "a drained population marks the pass complete"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the re-drive pass rewrites no created_at", async () => {
    const dir = await makeInvocationSyncDir("aci-redrive-createdat-");
    const db = await openDb(dir);
    try {
      await db.importer.importSession(
        skillSession("session-createdat", [SKILL_CONTENT_V1]),
        "claude"
      );
      const target = buildAgentComponentInvocationSyncSourceKey("target-ca");
      const prepare = db.syncSource.prepareInvocationSyncTarget;
      assert.ok(prepare);
      await prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 10);
      await strandSession(
        db,
        target,
        "session-createdat",
        AgentComponentInvocationSyncRejectReason.ValidationFailed
      );

      await resetRedriveSentinel(db);

      const before = await readAllCreatedAt(db);
      assert.ok(before.length > 0);
      const result = await redriveValidationFailedInvocationParts(db.prisma);
      assert.deepEqual(result, {
        redrivenSessions: 1,
        skippedMixedSessions: 0,
      });
      assert.deepEqual(
        await readAllCreatedAt(db),
        before,
        "the re-drive must not rewrite any row's created_at"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a second run does not re-drive a newly dead-lettered validation_failed row", async () => {
    const dir = await makeInvocationSyncDir("aci-redrive-once-");
    const db = await openDb(dir);
    try {
      await db.importer.importSession(
        skillSession("session-once", [SKILL_CONTENT_V1]),
        "claude"
      );
      const target = buildAgentComponentInvocationSyncSourceKey("target-once");
      const prepare = db.syncSource.prepareInvocationSyncTarget;
      assert.ok(prepare);
      await prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 10);
      await strandSession(
        db,
        target,
        "session-once",
        AgentComponentInvocationSyncRejectReason.ValidationFailed
      );

      await resetRedriveSentinel(db);
      assert.deepEqual(
        await redriveValidationFailedInvocationParts(db.prisma),
        { redrivenSessions: 1, skippedMixedSessions: 0 },
        "the first run re-drives"
      );
      await prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 10);

      const strandedAgain = await strandSession(
        db,
        target,
        "session-once",
        AgentComponentInvocationSyncRejectReason.ValidationFailed
      );
      assert.equal(
        await redriveValidationFailedInvocationParts(db.prisma),
        null,
        "a second run must return without scanning"
      );
      await prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 10);

      const rows = await readDeliveryRows(db, target, "session-once");
      assert.ok(rows.length > 0);
      for (const row of rows) {
        assert.equal(
          row.status,
          OutboxStatus.DeadLettered,
          "the re-drive is one-shot; a later dead-letter stays parked"
        );
        assert.equal(row.created_at, strandedAgain);
      }
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("rows dead-lettered for another cause are left alone", async () => {
    const dir = await makeInvocationSyncDir("aci-redrive-other-");
    const db = await openDb(dir);
    try {
      await db.importer.importSession(
        skillSession("session-other", [SKILL_CONTENT_V1]),
        "claude"
      );
      await db.importer.importSession(
        skillSession("session-mixed", [SKILL_CONTENT_V1]),
        "claude"
      );
      const target = buildAgentComponentInvocationSyncSourceKey("target-other");
      const prepare = db.syncSource.prepareInvocationSyncTarget;
      assert.ok(prepare);
      await prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 10);
      const otherCreatedAt = await strandSession(
        db,
        target,
        "session-other",
        AgentComponentInvocationSyncLocalError.SessionMissingHorizonExhausted
      );
      const mixedCreatedAt = await strandSession(
        db,
        target,
        "session-mixed",
        AgentComponentInvocationSyncRejectReason.ValidationFailed
      );
      await addSiblingPartWithCause(
        db,
        target,
        "session-mixed",
        AgentComponentInvocationSyncLocalError.SessionMissingHorizonExhausted
      );

      await resetRedriveSentinel(db);
      assert.deepEqual(
        await redriveValidationFailedInvocationParts(db.prisma),
        { redrivenSessions: 0, skippedMixedSessions: 1 },
        "only the mixed session is a declined candidate; the other is not one at all"
      );
      await prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 10);

      for (const [sessionId, createdAt] of [
        ["session-other", otherCreatedAt],
        ["session-mixed", mixedCreatedAt],
      ] as const) {
        const rows = await readDeliveryRows(db, target, sessionId);
        assert.ok(rows.length > 0, `${sessionId} lost its rows`);
        for (const row of rows) {
          assert.equal(row.status, OutboxStatus.DeadLettered);
          assert.equal(
            Number(row.attempt_count),
            EXHAUSTED_ATTEMPTS,
            "an untouched row keeps the evidence of how hard the lane tried"
          );
          assert.equal(row.created_at, createdAt);
        }
      }
      assert.deepEqual(
        (await readDeliveryRows(db, target, "session-other")).map(
          (row) => row.last_error
        ),
        [AgentComponentInvocationSyncLocalError.SessionMissingHorizonExhausted]
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the promotion step reports the re-drive tally on the diagnostic sink", async () => {
    const dir = await makeInvocationSyncDir("aci-redrive-count-");
    const logged: string[] = [];
    const db = await openDb(dir, (message: string) => logged.push(message));
    try {
      for (const sessionId of ["session-count-ok", "session-count-mixed"]) {
        await db.importer.importSession(
          skillSession(sessionId, [SKILL_CONTENT_V1]),
          "claude"
        );
      }
      const target = buildAgentComponentInvocationSyncSourceKey("target-count");
      const prepare = db.syncSource.prepareInvocationSyncTarget;
      assert.ok(prepare);
      await prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 10);
      assert.deepEqual(
        logged.filter((m) => REDRIVE_TALLY.test(m)),
        []
      );

      await strandSession(
        db,
        target,
        "session-count-ok",
        AgentComponentInvocationSyncRejectReason.ValidationFailed
      );
      await resetRedriveSentinel(db);
      await prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 10);

      assert.deepEqual(
        logged.filter((message) => REDRIVE_TALLY.test(message)),
        [
          "invocation sync validation re-drive (ISS-6909): handed 1 session(s) back to promotion, declined 0 carrying another dead-letter cause",
        ],
        "a re-drive with nothing declined still reports"
      );

      await strandSession(
        db,
        target,
        "session-count-mixed",
        AgentComponentInvocationSyncRejectReason.ValidationFailed
      );
      await addSiblingPartWithCause(
        db,
        target,
        "session-count-mixed",
        AgentComponentInvocationSyncLocalError.SessionMissingHorizonExhausted
      );
      await resetRedriveSentinel(db);
      await prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 10);

      assert.deepEqual(
        logged.filter((message) => REDRIVE_TALLY.test(message)).slice(1),
        [
          "invocation sync validation re-drive (ISS-6909): handed 0 session(s) back to promotion, declined 1 carrying another dead-letter cause",
        ],
        "a declined mixed-cause session reports even with nothing re-driven"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
