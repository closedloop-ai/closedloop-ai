import {
  BranchActivityAtomVersion,
  BranchActivityAttributionKind,
  BranchActivityEvidenceCompleteness,
  BranchActivitySource,
} from "@repo/api/src/types/branch-activity";
import { withDb } from "@repo/database";
import { v7 } from "uuid";
import { createComputeTarget } from "@/__tests__/utils/chunked-sync-test-helpers";
import { createTestUser } from "@/__tests__/utils/db-helpers";
import {
  BranchActivityPersistStatus,
  persistBranchActivityAtomInTransaction,
} from "@/app/branches/branch-activity-evidence";
import type { OrganizationTracker } from "./repository-authority.test-fixtures";
import {
  createSession,
  linkWrote,
  type World,
} from "./session-link-facts.test-fixtures";
import {
  type PublicationWorld,
  seedPublicationWorld,
} from "./verified-publication.test-fixtures";

export const LAST_ACTIVITY_ENQUEUE_MIGRATION =
  "20261117200100_iss13964_stored_value_last_activity_v1";

export const RECEIVED_AT = new Date("2026-11-10T12:00:00.000Z");
export const SESSION_AT = new Date("2026-11-08T09:00:00.000Z");
export const LATER_SESSION_AT = new Date("2026-11-09T09:00:00.000Z");
export const ATOM_AT = new Date("2026-11-10T09:00:00.000Z");
export const OLDER_ATOM_AT = new Date("2026-11-07T09:00:00.000Z");

const HOUR_MS = 3_600_000;

export function hoursAfterReceipt(hours: number): Date {
  return new Date(RECEIVED_AT.getTime() + hours * HOUR_MS);
}

export type ActivityWorld = PublicationWorld & World;

export async function seedActivityWorld(
  organizations: OrganizationTracker
): Promise<ActivityWorld> {
  const world = await seedPublicationWorld(organizations);
  const owner = await createTestUser(world.organizationId);
  const target = await createComputeTarget(
    world.organizationId,
    owner.id,
    `iss13964-activity-${v7()}`
  );
  return { ...world, ownerId: owner.id, targets: [target] };
}

export async function createLinkedSession(
  world: ActivityWorld,
  branchIds: readonly string[],
  lastActivityAt: Date
): Promise<string> {
  const sessionId = await createSession(world, { lastActivityAt });
  for (const branchId of branchIds) {
    await linkWrote(world, [sessionId], branchId);
  }
  return sessionId;
}

type AtomOptions = {
  source?: BranchActivitySource;
  pullRequestId?: string;
};

export async function persistAtom(
  world: ActivityWorld,
  branchId: string,
  occurredAt: Date,
  options: AtomOptions = {}
): Promise<void> {
  const result = await withDb.tx((tx) =>
    persistBranchActivityAtomInTransaction(tx, {
      organizationId: world.organizationId,
      branchArtifactId: branchId,
      receivedAt: RECEIVED_AT,
      atom: {
        version: BranchActivityAtomVersion.V1,
        source: options.source ?? BranchActivitySource.GitHead,
        sourceEventId: `iss13964-${v7()}`,
        occurredAt: occurredAt.toISOString(),
        attribution: options.pullRequestId
          ? {
              kind: BranchActivityAttributionKind.PullRequest,
              pullRequestId: options.pullRequestId,
            }
          : { kind: BranchActivityAttributionKind.Branch },
        completeness: BranchActivityEvidenceCompleteness.Complete,
      },
    })
  );
  if (result.status !== BranchActivityPersistStatus.Inserted) {
    throw new Error(`atom was not inserted: ${result.status}`);
  }
}

export async function insertAtomRow(
  world: ActivityWorld,
  branchId: string,
  occurredAt: Date,
  options: AtomOptions = {}
): Promise<void> {
  await withDb((db) =>
    db.branchActivityAtom.create({
      data: {
        version: BranchActivityAtomVersion.V1,
        organizationId: world.organizationId,
        branchArtifactId: branchId,
        source: options.source ?? BranchActivitySource.GitHead,
        sourceEventId: `iss13964-${v7()}`,
        occurredAt,
        attributionKind: options.pullRequestId
          ? BranchActivityAttributionKind.PullRequest
          : BranchActivityAttributionKind.Branch,
        pullRequestDetailId: options.pullRequestId ?? null,
        completeness: BranchActivityEvidenceCompleteness.Complete,
        createdAt: RECEIVED_AT,
      },
      select: { id: true },
    })
  );
}

export async function setSessionLastActivity(
  sessionId: string,
  lastActivityAt: Date
): Promise<void> {
  await withDb((db) =>
    db.sessionDetail.update({
      where: { artifactId: sessionId },
      data: { lastActivityAt },
      select: { artifactId: true },
    })
  );
}

export async function setPullRequestBranch(
  pullRequestId: string,
  branchId: string
): Promise<void> {
  await withDb((db) =>
    db.pullRequestDetail.update({
      where: { id: pullRequestId },
      data: { branchArtifactId: branchId },
      select: { id: true },
    })
  );
}
