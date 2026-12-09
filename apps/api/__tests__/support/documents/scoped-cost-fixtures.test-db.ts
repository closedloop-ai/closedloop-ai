import { ArtifactType } from "@repo/api/src/types/artifact";
import { AttributionRelationshipKind } from "@repo/api/src/types/attribution-evidence";
import { BranchStatus } from "@repo/api/src/types/branch";
import { DocumentType } from "@repo/api/src/types/document";
import type {
  DocumentCostScope,
  DocumentCostsResponse,
  DocumentCostWindow,
} from "@repo/api/src/types/document-costs";
import { withDb } from "@repo/database";
import { documentCostScopeService } from "@/app/documents/document-cost-scope-service";
import {
  type createCommittedTestOrganizationTracker,
  createTestSessionDetail,
  createTestUser,
} from "../../utils/db-helpers";
import {
  type SeededIssue,
  seedIssueWrittenBySession,
  seedStoredAllocation,
  seedStoredShare,
  seedWritingEvidence,
} from "./issue-cost-fixtures.test-db";

export const COST_FIXTURE_NOW = new Date("2026-10-02T12:00:00.000Z");

export async function read(
  seed: Seed,
  scope: DocumentCostScope,
  window: DocumentCostWindow
): Promise<DocumentCostsResponse> {
  const result = await documentCostScopeService.read(
    seed.organizationId,
    seed.userId,
    { artifactIds: [], scope, ...window }
  );
  if (!result.ok) {
    throw new Error(
      `scoped cost read refused: ${JSON.stringify(result.error)}`
    );
  }
  return result.value;
}

export type Seed = { organizationId: string; userId: string };

export async function seedProject(seed: Seed): Promise<string> {
  const project = await withDb((db) =>
    db.project.create({
      data: {
        organizationId: seed.organizationId,
        name: "cost-predicate-project",
        createdById: seed.userId,
      },
      select: { id: true },
    })
  );
  return project.id;
}

export function anyTypeScope(projectId: string): DocumentCostScope {
  return { allArtifactTypes: true, projectId };
}

export async function seedBranchShare(
  seed: Seed,
  projectId: string,
  day: string,
  dollars: number | null,
  versions: { contractVersion?: number; policyVersion?: number } = {}
): Promise<{ branchId: string; sessionId: string }> {
  const sessionId = await createTestSessionDetail({
    organizationId: seed.organizationId,
    userId: seed.userId,
    label: "iss13833-branch-writer",
  });
  const branch = await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId: seed.organizationId,
        projectId,
        type: ArtifactType.Branch,
        name: "iss13833-branch",
        status: BranchStatus.Open,
      },
      select: { id: true },
    })
  );
  await seedWritingEvidence(
    seed.organizationId,
    sessionId,
    branch.id,
    AttributionRelationshipKind.Implementation
  );
  await seedStoredAllocation(
    seed.organizationId,
    sessionId,
    COST_FIXTURE_NOW,
    versions
  );
  await seedStoredShare(
    seed.organizationId,
    { issueId: branch.id, sessionId },
    day,
    dollars,
    COST_FIXTURE_NOW
  );
  return { branchId: branch.id, sessionId };
}

export function seedIssue(seed: Seed, existingSession?: string) {
  return seedIssueWrittenBySession(
    seed.organizationId,
    seed.userId,
    existingSession
  );
}

export function seedDocument(
  seed: Seed,
  subtype: DocumentType,
  projectId?: string
) {
  return seedIssueWrittenBySession(
    seed.organizationId,
    seed.userId,
    undefined,
    {
      subtype,
      ...(projectId ? { projectId } : {}),
    }
  );
}

export function seedAllocation(
  organizationId: string,
  sessionId: string,
  versions: { contractVersion?: number; policyVersion?: number } = {}
) {
  return seedStoredAllocation(
    organizationId,
    sessionId,
    COST_FIXTURE_NOW,
    versions
  );
}

export function seedShare(
  seed: Seed,
  issue: SeededIssue,
  day: string,
  dollars: number | null
) {
  return seedStoredShare(
    seed.organizationId,
    issue,
    day,
    dollars,
    COST_FIXTURE_NOW
  );
}

export async function bothPaths(
  seed: Seed,
  issueIds: string[],
  window: DocumentCostWindow = {}
): Promise<{
  aggregate: DocumentCostsResponse;
  perDocument: DocumentCostsResponse;
}> {
  return {
    aggregate: await read(seed, { types: [DocumentType.Feature] }, window),
    perDocument: await read(
      seed,
      { types: [DocumentType.Feature], artifactIds: issueIds },
      window
    ),
  };
}

export function cards(response: DocumentCostsResponse) {
  const {
    artifacts: _artifacts,
    sessionCosts: _sessionCosts,
    ...rest
  } = response;
  return rest;
}

export async function seedOrganizationIn(
  organizations: ReturnType<typeof createCommittedTestOrganizationTracker>
): Promise<Seed> {
  const organizationId = await organizations.create();
  const user = await createTestUser(organizationId);
  return { organizationId, userId: user.id };
}
