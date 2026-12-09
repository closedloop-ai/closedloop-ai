import {
  AttributionRelationshipKind,
  OperationEvidenceOutcome,
  OperationKind,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import { BranchStatus } from "@repo/api/src/types/branch";
import { DocumentStatus } from "@repo/api/src/types/document";
import { ArtifactSubtype, ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  ALLOCATION_FIXTURE_DAY_ONE,
  type AllocationFixture,
  readStoredAllocationShares,
  seedAllocationFixture,
  seedAllocationTokenEvents,
} from "@/__tests__/support/agent-sessions/attribution/allocation-backfill.test-db";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestSessionDetail,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { generateSlug } from "@/app/documents/document-utils";
import { persistSessionAllocationProjection } from "./session-allocation-projection";

const tracker = createCommittedTestOrganizationTracker();

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-13966 receipt-only stored allocation",
  () => {
    afterEach(async () => {
      await tracker.cleanup();
    });

    it("credits a receipt-bound write and not a write corroborated by owner and window", async () => {
      const organizationId = await tracker.create();
      const fixture = await seedAllocationFixture(organizationId);
      const corroborated = await seedDocument(fixture);
      await seedEvidence(fixture.agentSessionId, organizationId, {
        targetArtifactId: corroborated,
        relationshipKind: AttributionRelationshipKind.Revision,
        operationKind: OperationKind.UpdateFields,
        source: OperationSource.HistoricalRecord,
      });
      await seedEvents(fixture.agentSessionId);

      const outcome = await project(fixture);

      expect(outcome).toEqual({
        firstAllocation: true,
        stored: true,
        shareRows: 1,
        recipientCount: 1,
      });
      const recipients = (await readStoredAllocationShares(fixture)).map(
        (share) => share.recipientArtifactId
      );
      expect(recipients).toEqual([fixture.recipientArtifactId]);
    });

    it("keeps the credit of repository write evidence, which carries no receipt", async () => {
      const organizationId = await tracker.create();
      const user = await createTestUser(organizationId);
      const agentSessionId = await createTestSessionDetail({
        label: "receipt-only-repository",
        organizationId,
        userId: user.id,
      });
      const branchId = await withDb(async (db) => {
        const branch = await db.artifact.create({
          data: {
            createdById: user.id,
            name: "feat/receipt-only",
            organizationId,
            status: BranchStatus.Open,
            type: ArtifactType.BRANCH,
          },
          select: { id: true },
        });
        return branch.id;
      });
      await seedEvidence(agentSessionId, organizationId, {
        targetArtifactId: branchId,
        relationshipKind: AttributionRelationshipKind.Implementation,
        operationKind: OperationKind.Unsupported,
        source: OperationSource.Repository,
      });
      await seedEvents(agentSessionId);

      const outcome = await project({ organizationId, agentSessionId });

      expect(outcome).toEqual({
        firstAllocation: true,
        stored: true,
        shareRows: 1,
        recipientCount: 1,
      });
      const shares = await readStoredAllocationShares({
        organizationId,
        agentSessionId,
      });
      expect(shares.map((share) => share.recipientArtifactId)).toEqual([
        branchId,
      ]);
    });
  }
);

function project(
  fixture: Pick<AllocationFixture, "organizationId" | "agentSessionId">
) {
  return persistSessionAllocationProjection({
    organizationId: fixture.organizationId,
    agentSessionId: fixture.agentSessionId,
    implementationPending: false,
  });
}

function seedEvents(agentSessionId: string): Promise<unknown> {
  return seedAllocationTokenEvents({ agentSessionId }, [
    {
      id: "receipt-only-1",
      atMs: ALLOCATION_FIXTURE_DAY_ONE,
      inputTokens: 1000n,
      cost: "0.01",
    },
  ]);
}

async function seedDocument(fixture: AllocationFixture): Promise<string> {
  const projectId = await createTestProject(
    fixture.organizationId,
    fixture.userId
  );
  return await withDb(async (db) => {
    const document = await db.artifact.create({
      data: {
        createdById: fixture.userId,
        name: "Corroborated",
        organizationId: fixture.organizationId,
        projectId,
        slug: generateSlug(),
        status: DocumentStatus.Draft,
        subtype: ArtifactSubtype.PRD,
        type: ArtifactType.DOCUMENT,
      },
      select: { id: true },
    });
    return document.id;
  });
}

function seedEvidence(
  agentSessionId: string,
  organizationId: string,
  row: {
    targetArtifactId: string;
    relationshipKind: AttributionRelationshipKind;
    operationKind: OperationKind;
    source: OperationSource;
  }
): Promise<unknown> {
  return withDb((db) =>
    db.agentSessionOperationEvidence.create({
      data: {
        agentSessionId,
        organizationId,
        claimKey: `receipt-only:${row.targetArtifactId}`,
        extractorVersion: 1,
        invokedAt: new Date(ALLOCATION_FIXTURE_DAY_ONE),
        effectiveAt: new Date(ALLOCATION_FIXTURE_DAY_ONE),
        outcome: OperationEvidenceOutcome.Committed,
        policyVersion: 1,
        ...row,
      },
      select: { id: true },
    })
  );
}
