import {
  AttributionRelationshipKind,
  OperationEvidenceOutcome,
  OperationKind,
  OperationReceiptOutcome,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import { DocumentStatus } from "@repo/api/src/types/document";
import { TokenSourceIdentityAvailability } from "@repo/api/src/types/token-cost-provenance";
import {
  ArtifactSubtype,
  ArtifactType,
  Prisma,
  type TransactionClient,
  withDb,
} from "@repo/database";
import {
  createTestProject,
  createTestSessionDetail,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { generateSlug } from "@/app/documents/document-utils";

export const ALLOCATION_FIXTURE_MODEL = "claude-sonnet-4-20250514";
export const ALLOCATION_FIXTURE_DAY_ONE = Date.parse(
  "2026-10-20T09:30:00.000Z"
);
export const ALLOCATION_FIXTURE_DAY_TWO = Date.parse(
  "2026-10-21T14:15:00.000Z"
);

export type AllocationFixture = {
  organizationId: string;
  userId: string;
  projectId: string;
  agentSessionId: string;
  recipientArtifactId: string;
};

export type AllocationFixtureEvent = {
  id: string;
  atMs: number;
  inputTokens: bigint;
  cost: string | null;
};

export async function seedAllocationFixture(
  organizationId: string,
  options: { sessionLabel?: string } = {}
): Promise<AllocationFixture> {
  const user = await createTestUser(organizationId);
  const projectId = await createTestProject(organizationId, user.id);
  const agentSessionId = await createTestSessionDetail({
    label: options.sessionLabel ?? "allocation-backfill",
    organizationId,
    userId: user.id,
  });
  const recipientArtifactId = await seedRecipient(
    organizationId,
    user.id,
    projectId,
    agentSessionId
  );
  return {
    agentSessionId,
    organizationId,
    projectId,
    recipientArtifactId,
    userId: user.id,
  };
}

export async function addAllocationRecipient(
  fixture: AllocationFixture
): Promise<string> {
  return await seedRecipient(
    fixture.organizationId,
    fixture.userId,
    fixture.projectId,
    fixture.agentSessionId
  );
}

export function seedAllocationTokenEvents(
  fixture: Pick<AllocationFixture, "agentSessionId">,
  events: readonly AllocationFixtureEvent[]
): Promise<unknown> {
  return withDb((db) =>
    db.agentSessionTokenEvent.createMany({
      data: events.map((event) => ({
        agentSessionId: fixture.agentSessionId,
        estimatedCost:
          event.cost === null ? null : new Prisma.Decimal(event.cost),
        eventCreatedAt: new Date(event.atMs),
        externalEventId: event.id,
        inputTokens: event.inputTokens,
        model: ALLOCATION_FIXTURE_MODEL,
        sourceIdentity: {
          availability: TokenSourceIdentityAvailability.Available,
          scheme: "test",
          sourceRecordIds: [event.id],
        },
      })),
    })
  );
}

export function readStoredAllocationShares(
  fixture: Pick<AllocationFixture, "agentSessionId" | "organizationId">
) {
  return withDb((db) =>
    db.agentSessionAllocationShare.findMany({
      orderBy: [{ recipientArtifactId: "asc" }, { bucketStart: "asc" }],
      where: {
        organizationId: fixture.organizationId,
        sessionArtifactId: fixture.agentSessionId,
      },
    })
  );
}

export function readStoredAllocation(
  fixture: Pick<AllocationFixture, "agentSessionId" | "organizationId">
) {
  return withDb((db) =>
    db.agentSessionAllocation.findFirst({
      where: {
        organizationId: fixture.organizationId,
        sessionArtifactId: fixture.agentSessionId,
      },
    })
  );
}

export function ageStoredAllocation(
  fixture: Pick<AllocationFixture, "agentSessionId" | "organizationId">
): Promise<number> {
  return withDb((db) =>
    db.$executeRaw(Prisma.sql`
      UPDATE agent_session_allocations
      SET as_of = as_of - interval '1 day'
      WHERE organization_id = ${fixture.organizationId}::uuid
        AND session_artifact_id = ${fixture.agentSessionId}::uuid
    `)
  );
}

export function sumBigInts(values: readonly bigint[]): bigint {
  return values.reduce((total, value) => total + value, 0n);
}

async function seedRecipient(
  organizationId: string,
  userId: string,
  projectId: string,
  agentSessionId: string
): Promise<string> {
  return await withDb(async (db) => {
    const document = await db.artifact.create({
      data: {
        createdById: userId,
        name: "Plan",
        organizationId,
        projectId,
        slug: generateSlug(),
        status: DocumentStatus.Draft,
        subtype: ArtifactSubtype.PRD,
        type: ArtifactType.DOCUMENT,
      },
      select: { id: true },
    });
    const receiptId = await seedCommittedCreateReceipt(db, {
      organizationId,
      principalUserId: userId,
      createdArtifactId: document.id,
      at: new Date(ALLOCATION_FIXTURE_DAY_ONE),
    });
    await db.agentSessionOperationEvidence.create({
      data: {
        agentSessionId,
        receiptId,
        claimKey: `claude:${document.id}`,
        extractorVersion: 1,
        invokedAt: new Date(ALLOCATION_FIXTURE_DAY_ONE),
        operationKind: OperationKind.Create,
        organizationId,
        outcome: OperationEvidenceOutcome.Committed,
        policyVersion: 1,
        relationshipKind: AttributionRelationshipKind.Creation,
        source: OperationSource.Mcp,
        targetArtifactId: document.id,
      },
      select: { id: true },
    });
    return document.id;
  });
}

export async function seedCommittedCreateReceipt(
  db: TransactionClient,
  receipt: {
    organizationId: string;
    principalUserId: string;
    createdArtifactId: string;
    at: Date;
  }
): Promise<string> {
  const row = await db.artifactOperationReceipt.create({
    data: {
      organizationId: receipt.organizationId,
      principalUserId: receipt.principalUserId,
      source: OperationSource.Mcp,
      operationKind: OperationKind.Create,
      targetArtifactId: receipt.createdArtifactId,
      createdArtifactId: receipt.createdArtifactId,
      outcome: OperationReceiptOutcome.Committed,
      requestedAt: receipt.at,
      committedAt: receipt.at,
    },
    select: { id: true },
  });
  return row.id;
}
