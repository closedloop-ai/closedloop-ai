import { randomUUID } from "node:crypto";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { TokenSourceIdentityAvailability } from "@repo/api/src/types/token-cost-provenance";
import { ArtifactType, Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { claudeTranscriptEntryUuidScheme } from "@repo/lib/harness/usage-dedup";
import { afterEach, describe, expect, it } from "vitest";
import {
  OWNED_USAGE_MODEL,
  type OwnedUsageOrg,
  ownedUsageOrganization,
  sessionWithUsage,
} from "@/__tests__/support/agent-sessions/attribution/owned-usage.test-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import {
  AllocationMaterializationReason,
  readSessionsNeedingAllocation,
} from "./allocation-materialization";
import { persistSessionAllocationProjection } from "./session-allocation-projection";

const SESSION_START = new Date("2026-10-24T09:00:00.000Z");
const FAR_FUTURE = new Date("2099-01-01T00:00:00.000Z");
const FAR_PAST = new Date("2000-01-01T00:00:00.000Z");
const LOCK_WAIT_DEADLINE_MS = 10_000;
const tracker = createCommittedTestOrganizationTracker();

async function readRow(artifactId: string): Promise<{
  updatedAt: Date;
  recordUpdatedAt: Date | null;
  ownerSortKey: string | null;
}> {
  return await withDb((db) =>
    db.sessionDetail.findUniqueOrThrow({
      select: { ownerSortKey: true, recordUpdatedAt: true, updatedAt: true },
      where: { artifactId },
    })
  );
}

async function bindUpdatedAt(
  artifactId: string,
  updatedAt: Date
): Promise<void> {
  await withDb(
    (db) =>
      db.$executeRaw`
      UPDATE session_detail
      SET updated_at = ${updatedAt}
      WHERE artifact_id = ${artifactId}::uuid
    `
  );
}

async function insertSessionDetailBinding(
  org: OwnedUsageOrg,
  updatedAt: Date
): Promise<string> {
  return await withDb(async (db) => {
    const artifact = await db.artifact.create({
      data: {
        organizationId: org.id,
        type: ArtifactType.SESSION,
        name: `session-raw-insert-${randomUUID().slice(0, 8)}`,
        status: SESSION_STATUS.ACTIVE,
        createdById: org.userId,
        assigneeId: org.userId,
      },
      select: { id: true },
    });
    const computeTarget = await db.computeTarget.create({
      data: {
        organizationId: org.id,
        userId: org.userId,
        machineName: `machine-raw-insert-${artifact.id}`,
        platform: "darwin",
      },
      select: { id: true },
    });
    await db.$executeRaw`
      INSERT INTO session_detail (
        artifact_id, organization_id, compute_target_id, external_session_id,
        session_started_at, session_updated_at, last_activity_at, updated_at
      ) VALUES (
        ${artifact.id}::uuid, ${org.id}::uuid, ${computeTarget.id}::uuid,
        ${`ext-${artifact.id}`}, ${SESSION_START}, ${SESSION_START},
        ${SESSION_START}, ${updatedAt}
      )
    `;
    return artifact.id;
  });
}

async function isBlockedOnSessionRowLock(): Promise<boolean> {
  const rows = await withDb(
    (db) =>
      db.$queryRaw<{ blocked: number }[]>`
        SELECT count(*)::int AS blocked FROM pg_stat_activity
        WHERE datname = current_database()
          AND wait_event_type = 'Lock'
          AND query LIKE '%FROM session_detail%FOR SHARE%'
      `
  );
  return (rows[0]?.blocked ?? 0) > 0;
}

async function readStoredMeasuredTokens(artifactId: string): Promise<bigint> {
  const rows = await withDb(
    (db) =>
      db.$queryRaw<{ measured: bigint }[]>`
        SELECT measured_tokens AS measured FROM agent_session_allocations
        WHERE session_artifact_id = ${artifactId}::uuid
      `
  );
  return rows[0]?.measured ?? -1n;
}

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-13426 session_detail.updated_at is database time",
  () => {
    afterEach(() => tracker.cleanup());

    it("discards a far-PAST value bound on insert", async () => {
      const org = await ownedUsageOrganization(tracker);
      const artifactId = await insertSessionDetailBinding(org, FAR_PAST);

      const row = await readRow(artifactId);

      expect(row.updatedAt.getTime()).toBeGreaterThan(FAR_PAST.getTime());
    });

    it("discards a far-FUTURE value, which a fast app clock would bind", async () => {
      const org = await ownedUsageOrganization(tracker);
      const session = await sessionWithUsage(org, "fast-clock", SESSION_START, [
        { uuid: "iss13426-fast", input: 10n },
      ]);

      await bindUpdatedAt(session.agentSessionId, FAR_FUTURE);
      const row = await readRow(session.agentSessionId);

      expect(row.updatedAt.getTime()).toBeLessThan(FAR_FUTURE.getTime());
    });

    it("discards a far-PAST value, which is the hazardous direction", async () => {
      const org = await ownedUsageOrganization(tracker);
      const session = await sessionWithUsage(org, "slow-clock", SESSION_START, [
        { uuid: "iss13426-slow", input: 10n },
      ]);

      await bindUpdatedAt(session.agentSessionId, FAR_PAST);
      const row = await readRow(session.agentSessionId);

      expect(row.updatedAt.getTime()).toBeGreaterThan(FAR_PAST.getTime());
    });

    it("replaces the bound value BEFORE ISS-13034 derives record_updated_at", async () => {
      const org = await ownedUsageOrganization(tracker);
      const session = await sessionWithUsage(org, "ordering", SESSION_START, [
        { uuid: "iss13426-ordering", input: 10n },
      ]);

      await bindUpdatedAt(session.agentSessionId, FAR_PAST);
      const row = await readRow(session.agentSessionId);

      expect(row.recordUpdatedAt).not.toBeNull();
      expect(row.recordUpdatedAt?.getTime()).toBeGreaterThanOrEqual(
        row.updatedAt.getTime()
      );
      expect(row.recordUpdatedAt?.getTime()).toBeGreaterThan(
        FAR_PAST.getTime()
      );
    });

    it("does not advance on a stored-column write that leaves it alone", async () => {
      const org = await ownedUsageOrganization(tracker);
      const session = await sessionWithUsage(
        org,
        "bookkeeping",
        SESSION_START,
        [{ uuid: "iss13426-bookkeeping", input: 10n }]
      );
      const before = await readRow(session.agentSessionId);

      await withDb(
        (db) =>
          db.$executeRaw`
          UPDATE session_detail
          SET owner_sort_key = 'iss13426-renamed'
          WHERE artifact_id = ${session.agentSessionId}::uuid
        `
      );
      const after = await readRow(session.agentSessionId);

      expect(after.ownerSortKey).toBe("iss13426-renamed");
      expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
    });

    it("selects a session whose write the database stamped after `as_of`", async () => {
      const org = await ownedUsageOrganization(tracker);
      const session = await sessionWithUsage(org, "selected", SESSION_START, [
        { uuid: "iss13426-selected", input: 10n },
      ]);
      const stored = await persistSessionAllocationProjection({
        agentSessionId: session.agentSessionId,
        implementationPending: false,
        organizationId: session.organizationId,
      });
      expect(stored.stored).toBe(true);

      await bindUpdatedAt(session.agentSessionId, FAR_PAST);
      const selected = await readSessionsNeedingAllocation({
        limit: 1000,
        organizationIds: [org.id],
      });
      const match = selected.find(
        (candidate) => candidate.sessionArtifactId === session.agentSessionId
      );

      expect(match?.reason).toBe(
        AllocationMaterializationReason.StaleSessionWrite
      );
    });

    it("waits out an uncommitted writer so the stored row includes its events", async () => {
      const org = await ownedUsageOrganization(tracker);
      const session = await sessionWithUsage(org, "in-flight", SESSION_START, [
        { uuid: "iss13426-before", input: 10n },
      ]);
      let releaseWriter!: () => void;
      const writerMayCommit = new Promise<void>((resolve) => {
        releaseWriter = resolve;
      });
      let markWritten!: () => void;
      const written = new Promise<void>((resolve) => {
        markWritten = resolve;
      });
      const writer = withDb.tx(
        async (tx) => {
          await tx.$executeRaw`
            UPDATE session_detail SET updated_at = ${FAR_PAST}
            WHERE artifact_id = ${session.agentSessionId}::uuid
          `;
          await tx.agentSessionTokenEvent.create({
            data: {
              agentSessionId: session.agentSessionId,
              externalEventId: "in-flight:iss13426-late",
              model: OWNED_USAGE_MODEL,
              inputTokens: 500n,
              estimatedCost: new Prisma.Decimal(0.0005),
              sourceIdentity: {
                availability: TokenSourceIdentityAvailability.Available,
                scheme: claudeTranscriptEntryUuidScheme,
                sourceRecordIds: ["iss13426-late"],
              },
              eventCreatedAt: SESSION_START,
            },
            select: { id: true },
          });
          markWritten();
          await writerMayCommit;
        },
        { timeout: 15_000, maxWait: 10_000 }
      );
      await written;

      let projectionSettled = false;
      const projection = persistSessionAllocationProjection({
        agentSessionId: session.agentSessionId,
        implementationPending: false,
        organizationId: session.organizationId,
      }).finally(() => {
        projectionSettled = true;
      });
      const deadline = Date.now() + LOCK_WAIT_DEADLINE_MS;
      while (
        !projectionSettled &&
        Date.now() < deadline &&
        !(await isBlockedOnSessionRowLock())
      ) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      releaseWriter();
      await writer;
      const outcome = await projection;

      expect(outcome.stored).toBe(true);
      expect(await readStoredMeasuredTokens(session.agentSessionId)).toBe(510n);
    });
  }
);
