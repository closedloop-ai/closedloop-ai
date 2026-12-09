import { randomUUID } from "node:crypto";
import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import {
  ATTRIBUTION_CONTRACT_VERSION,
  AttributionRelationshipKind,
  OperationEvidenceOutcome,
  OperationKind,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import { ArtifactRefRelation } from "@repo/api/src/types/session-artifact-link";
import { withDb } from "@repo/database";
import { ATTRIBUTION_POLICY_VERSION } from "@repo/lib/attribution/classify-operation";
import { createTestSessionDetail } from "@/__tests__/utils/db-helpers";
import {
  MICROS_PER_USD,
  SESSION_ALLOCATION_POLICY_VERSION,
} from "@/app/agent-sessions/service/attribution/session-allocation-inputs";

export type SeededIssue = { sessionId: string; issueId: string };

export async function seedIssueWrittenBySession(
  organizationId: string,
  userId: string,
  existingSession?: string,
  options: { subtype?: DocumentType; projectId?: string } = {}
): Promise<SeededIssue> {
  const sessionId =
    existingSession ??
    (await createTestSessionDetail({
      organizationId,
      userId,
      label: "issue-cost-fixture",
    }));
  const issueId = await withDb(async (db) => {
    const issue = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.Document,
        subtype: options.subtype ?? DocumentType.Feature,
        name: "issue-cost-fixture",
        status: DocumentStatus.Draft,
        ...(options.projectId ? { projectId: options.projectId } : {}),
      },
      select: { id: true },
    });
    await db.artifactLink.create({
      data: {
        organizationId,
        sourceId: sessionId,
        targetId: issue.id,
        linkType: LinkType.RelatesTo,
        metadata: { relation: ArtifactRefRelation.Created },
      },
      select: { id: true },
    });
    return issue.id;
  });
  await seedWritingEvidence(organizationId, sessionId, issueId);
  return { sessionId, issueId };
}

export async function seedWritingEvidence(
  organizationId: string,
  sessionId: string,
  targetArtifactId: string,
  relationshipKind: AttributionRelationshipKind = AttributionRelationshipKind.Creation,
  receiptId: string | null = randomUUID()
): Promise<void> {
  await withDb((db) =>
    db.agentSessionOperationEvidence.create({
      data: {
        organizationId,
        agentSessionId: sessionId,
        claimKey: `claude:toolu_${relationshipKind}_${targetArtifactId}`,
        targetArtifactId,
        relationshipKind,
        outcome: OperationEvidenceOutcome.Committed,
        operationKind: OperationKind.Create,
        source: OperationSource.Mcp,
        receiptId,
        extractorVersion: 1,
        policyVersion: ATTRIBUTION_POLICY_VERSION,
      },
      select: { id: true },
    })
  );
}

export async function seedStoredAllocation(
  organizationId: string,
  sessionId: string,
  asOf: Date,
  versions: { contractVersion?: number; policyVersion?: number } = {}
): Promise<void> {
  await withDb((db) =>
    db.agentSessionAllocation.create({
      data: {
        sessionArtifactId: sessionId,
        organizationId,
        contractVersion:
          versions.contractVersion ?? ATTRIBUTION_CONTRACT_VERSION,
        policyVersion:
          versions.policyVersion ?? SESSION_ALLOCATION_POLICY_VERSION,
        asOf,
      },
      select: { sessionArtifactId: true },
    })
  );
}

export async function seedStoredShare(
  organizationId: string,
  issue: SeededIssue,
  day: string,
  dollars: number | null,
  asOf: Date
): Promise<void> {
  await withDb((db) =>
    db.agentSessionAllocationShare.create({
      data: {
        organizationId,
        sessionArtifactId: issue.sessionId,
        recipientArtifactId: issue.issueId,
        bucketStart: new Date(`${day}T00:00:00.000Z`),
        provenTokens: 100n,
        provenCostMicros:
          dollars === null
            ? null
            : BigInt(Math.round(dollars * MICROS_PER_USD)),
        asOf,
      },
      select: { id: true },
    })
  );
}

export async function seedSessionUsage(
  sessionId: string,
  eventCreatedAt: Date
): Promise<void> {
  await withDb((db) =>
    db.agentSessionTokenEvent.create({
      data: {
        agentSessionId: sessionId,
        externalEventId: `issue-cost-fixture-${sessionId}`,
        model: "claude-opus-5",
        inputTokens: 10n,
        eventCreatedAt,
      },
      select: { id: true },
    })
  );
}

export async function seedIssueWithNoWriter(
  organizationId: string,
  subtype: DocumentType = DocumentType.Feature
): Promise<string> {
  const issue = await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.Document,
        subtype,
        name: `issue-cost-fixture-${subtype.toLowerCase()}`,
        status: DocumentStatus.Draft,
      },
      select: { id: true },
    })
  );
  return issue.id;
}

export async function seedSameOrganizationCopy(
  organizationId: string,
  userId: string,
  writerSessionId: string
): Promise<{ copyId: string; canonicalId: string }> {
  const copyId = await createTestSessionDetail({
    organizationId,
    userId,
    label: "issue-cost-fixture-copy",
  });
  const group = await withDb(async (db) => {
    const writer = await db.sessionDetail.findUniqueOrThrow({
      where: { artifactId: writerSessionId },
      select: { externalSessionId: true, harness: true },
    });
    await db.sessionDetail.update({
      where: { artifactId: copyId },
      data: {
        externalSessionId: writer.externalSessionId,
        harness: writer.harness,
      },
      select: { artifactId: true },
    });
    return await db.sessionDetail.findMany({
      where: { artifactId: { in: [writerSessionId, copyId] } },
      select: { artifactId: true, canonicalCopyId: true },
    });
  });
  const canonical = group.find((row) => row.canonicalCopyId === null);
  if (!canonical || group.length !== 2) {
    throw new Error(
      `seedSameOrganizationCopy: the ISS-12817 trigger did not form one group (${JSON.stringify(group)})`
    );
  }
  return { copyId, canonicalId: canonical.artifactId };
}
