/**
 * @file iss14772-replay-misses.test.ts
 * @description ISS-14772, (orchestrator) direction 2026-11-25 4:42 PM CST: every way a
 * capped session whose evidence was re-derived to complete can still fail to
 * reach the cloud is in scope. Each case starts from the capped set already
 * acknowledged by the cloud, re-derives through the production importer, and
 * judges delivery by the claim keys the transport accepted on the boot that
 * should re-send them. Harness: `helpers/capped-evidence-harness.ts`.
 */
import "./support/attribution-parse-policy.js";
import assert from "node:assert/strict";
import { SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import { describe, test } from "vitest";
import { VALIDATION_FAILED_REASON } from "../src/main/agent-sync/agent-session-sync-validation-failure.js";
import { claimUnownedSessionIdentity } from "../src/main/database/session-owner-identity.js";
import { OutboxStatus } from "../src/shared/sync-lane-contract.js";
import {
  allClaimKeys,
  type CappedEvidenceHarness,
  deliveredClaimKeys,
  fullSession,
  IDENTITY,
  REDERIVE_CLOCK,
  SESSION_ID,
  WRITES,
  withCappedSessionInCloud,
} from "./helpers/capped-evidence-harness.js";
import { makePopulatedSession } from "./normalized-session-test-utils.js";

const FOREIGN_SESSION_ID = "iss14772-foreign";
const FOREIGN_OWNER = {
  userId: "user-someone-else",
  organizationId: "org-someone-else",
};

describe("ISS-14772 a re-derived capped session reaches the cloud whatever the lane did in between", () => {
  test("PLN-2317 AC-7 a re-derive first sent while the cloud lacked evidence paging is re-sent in full once it pages", async () => {
    await withCappedSessionInCloud(async (harness) => {
      await rederive(harness);
      const pageZeroOnly = deliveredClaimKeys(
        await harness.bootAndSettle({ paging: false })
      );
      assert.ok(
        pageZeroOnly.length > 0 && pageZeroOnly.length < WRITES,
        `precondition: an unpaged cloud receives page 0 alone, got ${pageZeroOnly.length} claims`
      );

      assert.deepEqual(
        deliveredClaimKeys(await harness.bootAndSettle()),
        allClaimKeys()
      );
    });
  });

  test("PLN-2317 AC-7 a re-derive first sent while the cloud lacked token-event owners is re-sent in full once it has them", async () => {
    await withCappedSessionInCloud(async (harness) => {
      await rederive(harness);
      assert.deepEqual(
        deliveredClaimKeys(await harness.bootAndSettle({ owners: false })),
        [],
        "precondition: without owners the session goes with no evidence"
      );

      assert.deepEqual(
        deliveredClaimKeys(await harness.bootAndSettle()),
        allClaimKeys()
      );
    });
  });

  test("PLN-2317 AC-7 an unowned re-derived session first sent unpaged is re-sent in full once the cloud pages", async () => {
    await withCappedSessionInCloud(async (harness) => {
      await leaveSessionUnownedBesideAnotherAccount(harness);
      await rederive(harness);
      const pageZeroOnly = deliveredClaimKeys(
        await harness.bootAndSettle({ paging: false })
      );
      assert.ok(
        pageZeroOnly.length > 0 && pageZeroOnly.length < WRITES,
        `precondition: the unowned session is sent, page 0 alone, got ${pageZeroOnly.length} claims`
      );

      assert.deepEqual(
        deliveredClaimKeys(await harness.bootAndSettle()),
        allClaimKeys()
      );
    });
  });

  test("PLN-2317 AC-7 a session with only one owner column set is re-sent in full once the cloud pages", async () => {
    await withCappedSessionInCloud(async (harness) => {
      await leaveSessionUnownedBesideAnotherAccount(harness);
      await harness.db.run(
        "UPDATE sessions SET organization_id = $1 WHERE id = $2",
        FOREIGN_OWNER.organizationId,
        SESSION_ID
      );
      await rederive(harness);
      const pageZeroOnly = deliveredClaimKeys(
        await harness.bootAndSettle({ paging: false })
      );
      assert.ok(
        pageZeroOnly.length > 0 && pageZeroOnly.length < WRITES,
        `precondition: the half-owned session is sent, page 0 alone, got ${pageZeroOnly.length} claims`
      );

      assert.deepEqual(
        deliveredClaimKeys(await harness.bootAndSettle()),
        allClaimKeys()
      );
      const [owner] = await harness.db.prisma.client.$queryRawUnsafe<
        { organization_id: string | null; user_id: string | null }[]
      >(
        "SELECT organization_id, user_id FROM sessions WHERE id = $1",
        SESSION_ID
      );
      assert.deepEqual(
        owner,
        { organization_id: FOREIGN_OWNER.organizationId, user_id: null },
        "precondition: only the user owner column stayed null"
      );
    });
  });

  test("PLN-2317 AC-7 an unowned session is re-sent in full when the store already holds the owned-only replay marker", async () => {
    await withCappedSessionInCloud(async (harness) => {
      await leaveSessionUnownedBesideAnotherAccount(harness);
      await rederive(harness);
      const pageZeroOnly = deliveredClaimKeys(
        await harness.bootAndSettle({ paging: false })
      );
      assert.ok(
        pageZeroOnly.length > 0 && pageZeroOnly.length < WRITES,
        `precondition: the unowned session is sent, page 0 alone, got ${pageZeroOnly.length} claims`
      );
      // The marker as the owned-only replay wrote it once the cloud paged.
      await harness.db.run(
        "UPDATE sync_state SET operation_evidence_replay_owner = $1",
        JSON.stringify([IDENTITY.organizationId, IDENTITY.userId])
      );

      assert.deepEqual(
        deliveredClaimKeys(await harness.bootAndSettle()),
        allClaimKeys()
      );
    });
  });

  test("PLN-2317 AC-7 a re-derive under a sync cursor with no row yet (a new source key) is sent in full", async () => {
    await withCappedSessionInCloud(async (harness) => {
      await rederive(harness);

      assert.deepEqual(
        deliveredClaimKeys(
          await harness.bootAndSettle({
            computeTargetId: "target-iss14772-reconnected",
          })
        ),
        allClaimKeys()
      );
    });
  });

  test("PLN-2317 AC-7 a session set aside after the cloud rejected it as invalid is sent in full after its claims are re-derived", async () => {
    await withCappedSessionInCloud(async (harness) => {
      // The state the chunk-validation ladder leaves (three 30 s deferrals,
      // then dead-lettered): seeded, since the ladder runs on wall-clock time.
      await seedOutboxRow(harness, {
        status: OutboxStatus.DeadLettered,
        lastError: VALIDATION_FAILED_REASON,
        ackOmittedCycleCount: 0,
      });
      await harness.db.run(
        "UPDATE sync_state SET dead_lettered_ids = $1",
        JSON.stringify([SESSION_ID])
      );
      await rederive(harness);

      assert.deepEqual(
        deliveredClaimKeys(await harness.bootAndSettle()),
        allClaimKeys()
      );
    });
  });

  test("PLN-2317 AC-7 a session set aside with its ack-omitted budget spent is sent in full after its claims are re-derived", async () => {
    await withCappedSessionInCloud(async (harness) => {
      await seedOutboxRow(harness, {
        status: OutboxStatus.DeadLettered,
        lastError: SyncReason.AckOmitted,
        ackOmittedCycleCount: 3,
      });
      await harness.db.run(
        "UPDATE sync_state SET dead_lettered_ids = $1",
        JSON.stringify([SESSION_ID])
      );
      await rederive(harness);

      assert.deepEqual(
        deliveredClaimKeys(await harness.bootAndSettle()),
        allClaimKeys()
      );
    });
  });

  test("PLN-2317 AC-7 a withheld session is sent in full after its claims are re-derived", async () => {
    await withCappedSessionInCloud(async (harness) => {
      await seedOutboxRow(harness, {
        status: OutboxStatus.Withheld,
        lastError: null,
        ackOmittedCycleCount: 0,
      });
      await rederive(harness);

      assert.deepEqual(
        deliveredClaimKeys(await harness.bootAndSettle()),
        allClaimKeys()
      );
    });
  });
});

/** The ISS-14508 re-derive through the production importer, no service running. */
async function rederive(harness: CappedEvidenceHarness): Promise<void> {
  harness.setClock(REDERIVE_CLOCK);
  await harness.db.importer.importSession(fullSession(), "claude");
  const stored = await harness.storedClaimCount();
  if (stored !== WRITES) {
    throw new Error(
      `precondition: the re-derive stores all ${WRITES} claims, got ${stored}`
    );
  }
}

/**
 * The session carries no owner, and the store also holds another account's
 * session, so the boot owner claim (ISS-6168) leaves it unowned. Confirmed by
 * running that claim, not assumed.
 */
async function leaveSessionUnownedBesideAnotherAccount(
  harness: CappedEvidenceHarness
): Promise<void> {
  await harness.db.importer.importSession(
    makePopulatedSession({ sessionId: FOREIGN_SESSION_ID }),
    "claude"
  );
  await harness.db.run(
    "UPDATE sessions SET user_id = $1, organization_id = $2 WHERE id = $3",
    FOREIGN_OWNER.userId,
    FOREIGN_OWNER.organizationId,
    FOREIGN_SESSION_ID
  );
  await harness.db.run(
    "UPDATE sessions SET user_id = NULL, organization_id = NULL WHERE id = $1",
    SESSION_ID
  );
  await claimUnownedSessionIdentity(harness.db.prisma, IDENTITY);
  const [row] = await harness.db.prisma.client.$queryRawUnsafe<
    { user_id: string | null }[]
  >("SELECT user_id FROM sessions WHERE id = $1", SESSION_ID);
  if (row?.user_id !== null) {
    throw new Error(
      "precondition: the boot owner claim leaves the session unowned beside another account's session"
    );
  }
}

async function seedOutboxRow(
  harness: CappedEvidenceHarness,
  row: {
    status: OutboxStatus;
    lastError: string | null;
    ackOmittedCycleCount: number;
  }
): Promise<void> {
  const [state] = await harness.db.prisma.client.$queryRawUnsafe<
    { source_key: string }[]
  >("SELECT source_key FROM sync_state");
  if (!state) {
    throw new Error("precondition: the first boot wrote a sync cursor");
  }
  // The boot redrive ages rows by the wall clock, so "just set aside" is now.
  const now = new Date().toISOString();
  await harness.db.run(
    `INSERT INTO agent_session_sync_outbox
       (source_key, external_session_id, status, attempt_count, last_error,
        ack_omitted_cycle_count, created_at, updated_at)
     VALUES ($1, $2, $3, 5, $4, $5, $6, $6)`,
    state.source_key,
    SESSION_ID,
    row.status,
    row.lastError,
    row.ackOmittedCycleCount,
    now
  );
}
