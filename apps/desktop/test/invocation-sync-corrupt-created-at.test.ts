import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { describe, test } from "vitest";
import {
  AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
  AgentComponentInvocationSyncLocalError,
  buildAgentComponentInvocationSyncSourceKey,
} from "../src/main/agent-sync/agent-component-invocation-sync-constants.js";
import { SESSION_MISSING_INVALID_TIMESTAMP_MAX_ATTEMPTS } from "../src/main/agent-sync/invocation-sync-rejection-policy.js";
import {
  STORE_INTEGRITY_INITIAL_DELAY_MS_DEFAULT,
  STORE_INTEGRITY_INTERVAL_MS_DEFAULT,
} from "../src/main/database/database-integrity/store-integrity-probe.js";
import {
  INVOCATION_SYNC_OUTBOX_INTEGRITY_PAGE_SIZE,
  INVOCATION_SYNC_OUTBOX_QUARANTINE_REPORT_WINDOW_MS,
  runInvocationSyncOutboxIntegrityCheck,
} from "../src/main/database/invocation-sync-outbox-integrity.js";
import { OutboxStatus } from "../src/shared/sync-lane-contract.js";
import {
  collectInvocationSyncOutboxIssues as collectIssues,
  deliveryRows,
  makeInvocationSyncDir,
  NOW,
  openDb,
  SKILL_CONTENT_V1,
  SKILL_CONTENT_V2,
  sessionMissingService,
  skillSession,
} from "./helpers/invocation-sync-fixtures.js";

const CORRUPT_CREATED_AT = "not-a-timestamp";

describe("ISS-6209 a corrupt delivery row is quarantined and stops wedging promotion", () => {
  test("blocked while pending, quarantined by the lane, then the newer generation promotes", async () => {
    const dir = await makeInvocationSyncDir("aci-corrupt-");
    const db = await openDb(dir);
    const sessionId = "session-corrupt-created-at";
    const computeTargetId = "target-corrupt";
    const target = buildAgentComponentInvocationSyncSourceKey(computeTargetId);
    try {
      await db.importer.importSession(
        skillSession(sessionId, [SKILL_CONTENT_V1]),
        "claude"
      );
      const prepare = db.syncSource.prepareInvocationSyncTarget;
      assert.ok(prepare);
      await prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 10);

      const seeded = await deliveryRows(db, target, sessionId);
      assert.equal(seeded.length, 1, "the first generation must be promoted");
      assert.equal(seeded[0]?.status, OutboxStatus.Pending);
      const firstGenerationId = seeded[0]?.external_generation_id;
      assert.ok(firstGenerationId);

      await db.prisma.write((client) =>
        client.$executeRawUnsafe(
          `UPDATE agent_component_invocation_sync_outbox
              SET created_at = $1, permanent_attempt_count = $2
            WHERE source_key = $3 AND external_session_id = $4`,
          CORRUPT_CREATED_AT,
          SESSION_MISSING_INVALID_TIMESTAMP_MAX_ATTEMPTS - 1,
          target,
          sessionId
        )
      );

      await db.importer.importSession(
        skillSession(sessionId, [SKILL_CONTENT_V1, SKILL_CONTENT_V2]),
        "claude"
      );

      await prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 10);
      const blocked = await deliveryRows(db, target, sessionId);
      assert.deepEqual(
        blocked.map((row) => row.external_generation_id),
        [firstGenerationId],
        "while the corrupt row is pending, the newer generation must NOT be promoted"
      );

      await sessionMissingService(db, computeTargetId).syncOnce();

      const quarantined = await deliveryRows(db, target, sessionId);
      assert.equal(quarantined.length, 1);
      assert.equal(
        quarantined[0]?.status,
        OutboxStatus.DeadLettered,
        "an unreadable created_at must terminalize the row, not defer it forever"
      );
      assert.equal(
        quarantined[0]?.last_error,
        AgentComponentInvocationSyncLocalError.CorruptCreatedAt,
        "the row must name the corruption, not the ack reason that exposed it"
      );
      assert.equal(
        quarantined[0]?.created_at,
        CORRUPT_CREATED_AT,
        "the corrupt value must be left exactly as found, never repaired to a guess"
      );

      await prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 10);
      const promoted = await deliveryRows(db, target, sessionId);
      assert.ok(
        promoted.length > 0,
        "the session must be promotable once its corrupt row is quarantined"
      );
      assert.ok(
        promoted.every((row) => row.status === OutboxStatus.Pending),
        "the promoted generation must be live delivery work"
      );
      assert.ok(
        promoted.every(
          (row) => row.external_generation_id !== firstGenerationId
        ),
        "promotion must have superseded the wedged generation, not re-cloned it"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("ISS-6209 corrupt delivery rows reach the monitored store-integrity event", () => {
  test("the integrity scan counts a corrupt pending row and raises one content-free issue", async () => {
    const dir = await makeInvocationSyncDir("aci-corrupt-probe-");
    const db = await openDb(dir);
    const sessionId = "session-corrupt-probe";
    const target = buildAgentComponentInvocationSyncSourceKey("target-probe");
    try {
      await db.importer.importSession(
        skillSession(sessionId, [SKILL_CONTENT_V1]),
        "claude"
      );
      const prepare = db.syncSource.prepareInvocationSyncTarget;
      assert.ok(prepare);
      await prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 10);

      const healthy = await runInvocationSyncOutboxIntegrityCheck(db.prisma);
      assert.equal(healthy.unreadableCreatedAtRows, 0);
      assert.deepEqual(collectIssues(healthy), []);

      await db.prisma.write((client) =>
        client.$executeRawUnsafe(
          `UPDATE agent_component_invocation_sync_outbox
              SET created_at = $1
            WHERE source_key = $2 AND external_session_id = $3`,
          CORRUPT_CREATED_AT,
          target,
          sessionId
        )
      );

      const corrupt = await runInvocationSyncOutboxIntegrityCheck(db.prisma);
      assert.equal(corrupt.unreadableCreatedAtRows, 1);
      const issues = collectIssues(corrupt);
      assert.equal(issues.length, 1);
      assert.equal(issues[0]?.check, "invocation_sync_outbox");
      assert.equal(
        issues[0]?.category,
        "unreadable_invocation_sync_outbox_timestamp"
      );
      assert.equal(
        issues[0]?.object,
        "agent_component_invocation_sync_outbox",
        "`object` must be the table identifier the monitored event expects"
      );
      const serialized = JSON.stringify(issues[0]);
      assert.ok(!serialized.includes(sessionId));
      assert.ok(!serialized.includes(CORRUPT_CREATED_AT));

      const quarantinedAt = new Date(Date.parse(NOW)).toISOString();
      await db.prisma.write((client) =>
        client.$executeRawUnsafe(
          `UPDATE agent_component_invocation_sync_outbox
              SET status = $1, last_error = $2, updated_at = $3
            WHERE source_key = $4 AND external_session_id = $5`,
          OutboxStatus.DeadLettered,
          AgentComponentInvocationSyncLocalError.CorruptCreatedAt,
          quarantinedAt,
          target,
          sessionId
        )
      );
      const afterQuarantine = await runInvocationSyncOutboxIntegrityCheck(
        db.prisma,
        Date.parse(quarantinedAt)
      );
      assert.equal(
        afterQuarantine.unreadableCreatedAtRows,
        0,
        "the row has left the pending population"
      );
      assert.equal(
        afterQuarantine.recentlyQuarantinedCorruptRows,
        1,
        "the quarantined row must still be visible to the probe that reports it"
      );
      assert.deepEqual(
        collectIssues(afterQuarantine).map((issue) => issue.category),
        ["unreadable_invocation_sync_outbox_timestamp"],
        "quarantine must not silence the monitored event"
      );

      const afterWindow = await runInvocationSyncOutboxIntegrityCheck(
        db.prisma,
        Date.parse(quarantinedAt) +
          INVOCATION_SYNC_OUTBOX_QUARANTINE_REPORT_WINDOW_MS
      );
      assert.equal(
        afterWindow.recentlyQuarantinedCorruptRows,
        0,
        "past its report window the quarantined row must stop raising the issue"
      );
      assert.deepEqual(collectIssues(afterWindow), []);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the scan pages past its cursor without losing or double-counting rows", async () => {
    const dir = await makeInvocationSyncDir("aci-corrupt-page-");
    const db = await openDb(dir);
    const target = buildAgentComponentInvocationSyncSourceKey("target-page");
    const corruptRows = INVOCATION_SYNC_OUTBOX_INTEGRITY_PAGE_SIZE + 7;
    try {
      await db.prisma.write((client) =>
        client.agentComponentInvocationSyncOutbox.createMany({
          data: Array.from({ length: corruptRows }, (_, index) => ({
            sourceKey: target,
            externalSessionId: `session-page-${`${index}`.padStart(4, "0")}`,
            externalGenerationId: "g".repeat(64),
            partIndex: 0,
            partCount: 1,
            partHash: "h".repeat(64),
            sourceUpdatedAt: NOW,
            dataRevision: 1,
            sourceSequence: 0,
            payload: "{}",
            status: OutboxStatus.Pending,
            createdAt: CORRUPT_CREATED_AT,
            updatedAt: NOW,
          })),
        })
      );

      const scanned = await runInvocationSyncOutboxIntegrityCheck(db.prisma);
      assert.equal(
        scanned.unreadableCreatedAtRows,
        corruptRows,
        "every corrupt row across every page must be counted exactly once"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a row quarantined before the first probe still reaches the monitored event", async () => {
    const dir = await makeInvocationSyncDir("aci-corrupt-race-");
    const db = await openDb(dir);
    const sessionId = "session-corrupt-race";
    const computeTargetId = "target-race";
    const target = buildAgentComponentInvocationSyncSourceKey(computeTargetId);
    try {
      await db.importer.importSession(
        skillSession(sessionId, [SKILL_CONTENT_V1]),
        "claude"
      );
      const prepare = db.syncSource.prepareInvocationSyncTarget;
      assert.ok(prepare);
      await prepare(target, AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY, 10);
      await db.prisma.write((client) =>
        client.$executeRawUnsafe(
          `UPDATE agent_component_invocation_sync_outbox
              SET created_at = $1, permanent_attempt_count = $2
            WHERE source_key = $3 AND external_session_id = $4`,
          CORRUPT_CREATED_AT,
          SESSION_MISSING_INVALID_TIMESTAMP_MAX_ATTEMPTS - 1,
          target,
          sessionId
        )
      );

      await sessionMissingService(db, computeTargetId).syncOnce();
      const quarantined = await deliveryRows(db, target, sessionId);
      assert.equal(
        quarantined[0]?.status,
        OutboxStatus.DeadLettered,
        "the fixture must reproduce the race — the row is already quarantined"
      );
      const quarantinedAtMs = Date.parse(quarantined[0]?.updated_at ?? "");
      assert.ok(
        Number.isFinite(quarantinedAtMs),
        "the quarantine write must stamp a readable updated_at"
      );

      const firstProbe = await runInvocationSyncOutboxIntegrityCheck(
        db.prisma,
        quarantinedAtMs
      );
      assert.equal(
        firstProbe.unreadableCreatedAtRows,
        0,
        "the row is already out of the pending population — that is the race"
      );
      assert.equal(
        firstProbe.recentlyQuarantinedCorruptRows,
        1,
        "the probe must still see the corruption the lane quarantined without it"
      );
      assert.deepEqual(
        collectIssues(firstProbe).map((issue) => issue.category),
        ["unreadable_invocation_sync_outbox_timestamp"],
        "exactly one monitored issue, from the probe that owns the emit cadence"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the quarantine report window outlasts the probe's first-observation latency", () => {
    assert.ok(
      INVOCATION_SYNC_OUTBOX_QUARANTINE_REPORT_WINDOW_MS >
        STORE_INTEGRITY_INITIAL_DELAY_MS_DEFAULT +
          STORE_INTEGRITY_INTERVAL_MS_DEFAULT,
      "a quarantine must survive at least until the probe's second scheduled run"
    );
  });
});
