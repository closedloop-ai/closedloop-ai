import { ATTRIBUTION_CONTRACT_VERSION } from "@repo/api/src/types/attribution-evidence";
import { OPERATION_EVIDENCE_EXTRACTOR_VERSION } from "@repo/api/src/types/operation-claims";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  ALLOCATION_FIXTURE_DAY_ONE,
  type AllocationFixture,
  ageStoredAllocation,
  seedAllocationFixture,
  seedAllocationTokenEvents,
} from "@/__tests__/support/agent-sessions/attribution/allocation-backfill.test-db";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import {
  AllocationMaterializationReason,
  readAllocationMaterializationCoverage,
  readSessionsNeedingAllocation,
} from "./allocation-materialization";
import { SESSION_ALLOCATION_POLICY_VERSION } from "./session-allocation-inputs";
import { persistSessionAllocationProjection } from "./session-allocation-projection";
import {
  enqueueSessionAllocationRecomputes,
  parkAmbiguousSourceSessionAllocationRecomputes,
  readSessionAllocationRecomputeGenerations,
} from "./session-allocation-recompute-queue";

const tracker = createCommittedTestOrganizationTracker();
/** Above every fixture here, so the LIMIT never decides what a case selects. */
const TEST_SELECTION_LIMIT = 1000;

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-13132 allocation materialization predicate",
  () => {
    afterEach(async () => {
      await tracker.cleanup();
    });

    it("selects a session with no stored allocation, and stops selecting it once one is stored", async () => {
      const fixture = await seedMaterialized();

      const before = await needingWork(fixture.organizationId);
      expect(before).toEqual([
        {
          organizationId: fixture.organizationId,
          reason: AllocationMaterializationReason.Absent,
          sessionArtifactId: fixture.agentSessionId,
        },
      ]);
      const coverageBefore = await readAllocationMaterializationCoverage(
        fixture.organizationId
      );
      expect(coverageBefore).toEqual({ materialized: 0, sessions: 1 });

      await project(fixture);

      expect(await needingWork(fixture.organizationId)).toEqual([]);
      expect(
        await readAllocationMaterializationCoverage(fixture.organizationId)
      ).toEqual({ materialized: 1, sessions: 1 });
    });

    it("selects a session whose stored projection predates its own session write (AC-7)", async () => {
      const fixture = await seedMaterialized();
      await project(fixture);
      expect(await needingWork(fixture.organizationId)).toEqual([]);

      await ageStoredAllocation(fixture);

      expect(await needingWork(fixture.organizationId)).toEqual([
        {
          organizationId: fixture.organizationId,
          reason: AllocationMaterializationReason.StaleSessionWrite,
          sessionArtifactId: fixture.agentSessionId,
        },
      ]);
      expect(
        await readAllocationMaterializationCoverage(fixture.organizationId)
      ).toEqual({ materialized: 0, sessions: 1 });
    });

    it("selects a projection stored under a contract or policy version that is no longer current", async () => {
      const fixture = await seedMaterialized();
      await project(fixture);

      await setStoredVersions(fixture, {
        contractVersion: ATTRIBUTION_CONTRACT_VERSION + 1,
      });
      expect(await needingWork(fixture.organizationId)).toEqual([
        {
          organizationId: fixture.organizationId,
          reason: AllocationMaterializationReason.StaleContractVersion,
          sessionArtifactId: fixture.agentSessionId,
        },
      ]);

      await setStoredVersions(fixture, {
        contractVersion: ATTRIBUTION_CONTRACT_VERSION,
        policyVersion: SESSION_ALLOCATION_POLICY_VERSION - 1,
      });
      expect(await needingWork(fixture.organizationId)).toEqual([
        {
          organizationId: fixture.organizationId,
          reason: AllocationMaterializationReason.StalePolicyVersion,
          sessionArtifactId: fixture.agentSessionId,
        },
      ]);
    });

    it("does not select a projection whose evidence predates the current extractor, because recomputing cannot move that column", async () => {
      const fixture = await seedMaterialized();
      await project(fixture);

      const stored = await withDb((db) =>
        db.agentSessionAllocation.findFirst({
          select: { evidenceVersion: true },
          where: {
            organizationId: fixture.organizationId,
            sessionArtifactId: fixture.agentSessionId,
          },
        })
      );
      expect(stored?.evidenceVersion).toBeLessThan(
        OPERATION_EVIDENCE_EXTRACTOR_VERSION
      );
      expect(await needingWork(fixture.organizationId)).toEqual([]);
      expect(
        await readAllocationMaterializationCoverage(fixture.organizationId)
      ).toEqual({ materialized: 1, sessions: 1 });
    });

    it("never selects or counts another organization's session", async () => {
      const mine = await seedMaterialized();
      const theirs = await seedMaterialized();

      const selected = await needingWork(mine.organizationId);
      expect(selected.map((row) => row.sessionArtifactId)).toEqual([
        mine.agentSessionId,
      ]);
      expect(
        selected.some((row) => row.sessionArtifactId === theirs.agentSessionId)
      ).toBe(false);
      expect(
        await readAllocationMaterializationCoverage(mine.organizationId)
      ).toEqual({ materialized: 0, sessions: 1 });
    });

    it("does not select a session that already holds a recompute request", async () => {
      const fixture = await seedMaterialized();
      expect(await needingWork(fixture.organizationId)).toEqual([
        {
          organizationId: fixture.organizationId,
          reason: AllocationMaterializationReason.Absent,
          sessionArtifactId: fixture.agentSessionId,
        },
      ]);

      await enqueueSessionAllocationRecomputes({
        implementationPendingSessionIds: new Set(),
        organizationId: fixture.organizationId,
        sessionIds: [fixture.agentSessionId],
      });

      expect(await needingWork(fixture.organizationId)).toEqual([]);
      // The session is in flight, not done: a denominator that counted it as
      // materialized would publish the queue's depth as coverage.
      expect(
        await readAllocationMaterializationCoverage(fixture.organizationId)
      ).toEqual({ materialized: 0, sessions: 1 });
    });

    it("selects allocatable work behind queued sessions at lower ids (AC-4)", async () => {
      const organizationId = await tracker.create();
      // Seeded first, so UUIDv7 gives them the lower ids. ISS-14393 removed
      // the page these would have filled, so the starvation the case was
      // written for is gone with it; what the exclusion still owes is that a
      // queued session is not selected a second time while its request is in
      // flight. The ids are still ordered this way so the case keeps failing
      // the same way it used to if the exclusion goes.
      const queued: string[] = [];
      for (let index = 0; index < 3; index += 1) {
        queued.push(
          await seedSelectableSession(organizationId, `queued-${index}`)
        );
      }
      const allocatable = await seedSelectableSession(
        organizationId,
        "allocatable"
      );

      await enqueueSessionAllocationRecomputes({
        implementationPendingSessionIds: new Set(),
        organizationId,
        sessionIds: queued,
      });

      const selected = await readSessionsNeedingAllocation({
        limit: TEST_SELECTION_LIMIT,
        organizationIds: [organizationId],
      });

      expect(selected.map((row) => row.sessionArtifactId)).toEqual([
        allocatable,
      ]);
    });

    /**
     * AC-4's convergence rests on an enqueued session holding a request, and a
     * PARKED request is still a request — which is what stops a session the
     * drain refused from being selected on every run for ever. ISS-14393's
     * blocker was the other half: before it, a refusal deleted the request, so
     * nothing held the session back. Fails against a selection that treats a
     * parked row as absent.
     */
    it("does not select a session whose request is parked (AC-4)", async () => {
      const organizationId = await tracker.create();
      const refused = await seedSelectableSession(organizationId, "refused");
      const allocatable = await seedSelectableSession(
        organizationId,
        "allocatable"
      );
      await enqueueSessionAllocationRecomputes({
        implementationPendingSessionIds: new Set(),
        organizationId,
        sessionIds: [refused],
      });
      await parkAmbiguousSourceSessionAllocationRecomputes({
        observedGenerations: await readSessionAllocationRecomputeGenerations([
          refused,
        ]),
        organizationId,
        sessionIds: [refused],
      });

      const selected = await readSessionsNeedingAllocation({
        limit: TEST_SELECTION_LIMIT,
        organizationIds: [organizationId],
      });

      expect(selected.map((row) => row.sessionArtifactId)).toEqual([
        allocatable,
      ]);
    });

    /**
     * ISS-14393 AC-1: one read covers the fleet, so each row has to say which
     * organization it belongs to — the per-organization read knew that from
     * its own argument and the fill now reads it off the row to spend the
     * budget. Two organizations in one call is the case that can catch an
     * attribution that always echoes the first id.
     */
    it("attributes each selected row to its own organization in one read", async () => {
      const mine = await seedMaterialized();
      const theirs = await seedMaterialized();

      const selected = await readSessionsNeedingAllocation({
        limit: TEST_SELECTION_LIMIT,
        organizationIds: [mine.organizationId, theirs.organizationId],
      });

      expect(
        [...selected]
          .map((row) => ({
            organizationId: row.organizationId,
            sessionArtifactId: row.sessionArtifactId,
          }))
          .sort((left, right) =>
            left.sessionArtifactId.localeCompare(right.sessionArtifactId)
          )
      ).toEqual(
        [
          {
            organizationId: mine.organizationId,
            sessionArtifactId: mine.agentSessionId,
          },
          {
            organizationId: theirs.organizationId,
            sessionArtifactId: theirs.agentSessionId,
          },
        ].sort((left, right) =>
          left.sessionArtifactId.localeCompare(right.sessionArtifactId)
        )
      );
    });
  }
);

async function seedSelectableSession(
  organizationId: string,
  sessionLabel: string
): Promise<string> {
  const fixture = await seedAllocationFixture(organizationId, { sessionLabel });
  await seedAllocationTokenEvents(fixture, [
    {
      atMs: ALLOCATION_FIXTURE_DAY_ONE,
      cost: "0.000300",
      id: sessionLabel,
      inputTokens: 100n,
    },
  ]);
  return fixture.agentSessionId;
}

async function seedMaterialized(): Promise<AllocationFixture> {
  const organizationId = await tracker.create();
  const fixture = await seedAllocationFixture(organizationId);
  await seedAllocationTokenEvents(fixture, [
    {
      atMs: ALLOCATION_FIXTURE_DAY_ONE,
      cost: "0.000300",
      id: "e1",
      inputTokens: 100n,
    },
  ]);
  return fixture;
}

async function project(fixture: AllocationFixture): Promise<void> {
  const outcome = await persistSessionAllocationProjection({
    agentSessionId: fixture.agentSessionId,
    implementationPending: false,
    organizationId: fixture.organizationId,
  });
  if (!outcome.stored) {
    throw new Error(`fixture did not store: ${outcome.skip}`);
  }
}

function needingWork(organizationId: string) {
  return readSessionsNeedingAllocation({
    limit: TEST_SELECTION_LIMIT,
    organizationIds: [organizationId],
  });
}

function setStoredVersions(
  fixture: AllocationFixture,
  versions: { contractVersion?: number; policyVersion?: number }
): Promise<unknown> {
  return withDb((db) =>
    db.agentSessionAllocation.updateMany({
      data: versions,
      where: {
        organizationId: fixture.organizationId,
        sessionArtifactId: fixture.agentSessionId,
      },
    })
  );
}
