import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import {
  BranchParticipationKind,
  BranchStatus,
} from "@repo/api/src/types/branch";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { Client } from "pg";
import { v7 } from "uuid";
import { createComputeTarget } from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  type createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import type { BranchRefAggregate } from "@/app/agent-sessions/service/artifact-links/branch-ref-aggregate";
import {
  type SessionBranchLinkRow,
  upsertSessionBranchLinkRows,
} from "@/app/agent-sessions/service/artifact-links/session-branch-link-rows-upsert";
import {
  readSessionLinkFactsParity,
  type SessionLinkFactsRow,
} from "./derived-branch-oracle/session-link-facts";

export const REPOSITORY = "acme/iss13964";
export const PR_NUMBER = 7;
export const OBSERVED_AT = new Date("2026-11-01T09:00:00.000Z");

const ENQUEUE_MIGRATION =
  "20261113120200_iss13964_stored_value_session_link_facts_v1";

export type World = {
  organizationId: string;
  ownerId: string;
  targets: string[];
};

export type Facts = Omit<SessionLinkFactsRow, "branchId">;

type OrganizationTracker = ReturnType<
  typeof createCommittedTestOrganizationTracker
>;

export function readFacts(
  world: World
): Promise<{ stored: SessionLinkFactsRow[]; oracle: SessionLinkFactsRow[] }> {
  return withDb((db) => readSessionLinkFactsParity(db, world.organizationId));
}

export function rowsOf(expected: Record<string, Facts>): SessionLinkFactsRow[] {
  return Object.keys(expected)
    .sort()
    .map((branchId) => ({ branchId, ...expected[branchId] }));
}

export async function seedWorld(
  organizations: OrganizationTracker
): Promise<World> {
  const organizationId = await organizations.create();
  const owner = await createTestUser(organizationId);
  const targets = [
    await createComputeTarget(organizationId, owner.id, `iss13964-a-${v7()}`),
    await createComputeTarget(organizationId, owner.id, `iss13964-b-${v7()}`),
  ].sort();
  return { organizationId, ownerId: owner.id, targets };
}

export async function createBranches(
  world: { organizationId: string },
  count: number
): Promise<string[]> {
  const ids: string[] = [];
  for (let index = 0; index < count; index++) {
    const branch = await createBranch(world, {
      branchName: `feat/iss13964-${index}-${v7()}`,
    });
    ids.push(branch.id);
  }
  return ids;
}

export async function createSession(
  world: World,
  options: {
    lastActivityAt?: Date;
    target?: number;
    externalId?: string;
    projectId?: string;
  } = {}
): Promise<string> {
  const artifactId = await createSessionArtifact(world, options.projectId);
  await createSessionDetail(
    world,
    artifactId,
    options.externalId ?? `iss13964-${v7()}`,
    options.target ?? 0,
    options.lastActivityAt
  );
  return artifactId;
}

export async function createSessionArtifact(
  world: World,
  projectId?: string
): Promise<string> {
  const artifact = await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId: world.organizationId,
        projectId,
        type: ArtifactType.Session,
        name: `iss13964-session-${v7()}`,
        status: SESSION_STATUS.INACTIVE,
        createdById: world.ownerId,
      },
      select: { id: true },
    })
  );
  return artifact.id;
}

export async function createSessionDetail(
  world: World,
  artifactId: string,
  externalSessionId: string,
  target: number,
  lastActivityAt = OBSERVED_AT
): Promise<void> {
  await withDb((db) =>
    db.sessionDetail.create({
      data: {
        artifactId,
        organizationId: world.organizationId,
        computeTargetId: world.targets[target],
        externalSessionId,
        sessionStartedAt: lastActivityAt,
        sessionUpdatedAt: lastActivityAt,
        lastActivityAt,
      },
      select: { artifactId: true },
    })
  );
}

export function linkRow(
  targetId: string,
  participation: BranchParticipationKind | null,
  metadata: Record<string, unknown> = {
    linkKind: SessionArtifactLinkKind.SessionBranch,
    branchParticipation: participation,
  }
): SessionBranchLinkRow {
  return {
    targetId,
    data: {
      metadata,
      branchParticipation: participation,
      branchParticipationMethod: participation
        ? ArtifactRefMethod.GitCommand
        : null,
      branchParticipationObservedAt: participation ? OBSERVED_AT : null,
    },
  };
}

export function prMetadata(): Record<string, unknown> {
  return {
    linkKind: SessionArtifactLinkKind.SessionPr,
    linkKinds: [SessionArtifactLinkKind.SessionPr],
    relationTypes: [SessionPrRelationType.Created],
    repositoryFullName: REPOSITORY,
    prNumber: PR_NUMBER,
    prRefs: [
      {
        repositoryFullName: REPOSITORY,
        prNumber: PR_NUMBER,
        relationTypes: [SessionPrRelationType.Created],
      },
    ],
  };
}

export function wroteAggregate(branchName: string): BranchRefAggregate {
  return {
    repositoryFullName: REPOSITORY,
    branchName,
    method: ArtifactRefMethod.GitCommand,
    relation: ArtifactRefRelation.Created,
    observedAt: OBSERVED_AT.toISOString(),
    branchLifecycleEvents: [],
    branchRefObserved: true,
    directParticipation: BranchParticipationKind.Wrote,
    directParticipationMethod: ArtifactRefMethod.GitCommand,
    directParticipationObservedAt: OBSERVED_AT.toISOString(),
  };
}

export async function upsertRows(
  world: World,
  sessionArtifactId: string,
  rows: SessionBranchLinkRow[]
): Promise<void> {
  await withDb.tx((tx) =>
    upsertSessionBranchLinkRows(tx, {
      organizationId: world.organizationId,
      sessionArtifactId,
      rows,
    })
  );
}

export async function linkWrote(
  world: World,
  sessionArtifactIds: string[],
  branchId: string
): Promise<void> {
  for (const sessionArtifactId of sessionArtifactIds) {
    await upsertRows(world, sessionArtifactId, [
      linkRow(branchId, BranchParticipationKind.Wrote),
    ]);
  }
}

export async function linkIdOf(
  sourceId: string,
  targetId: string
): Promise<string> {
  const link = await withDb((db) =>
    db.artifactLink.findUniqueOrThrow({
      where: {
        sourceId_targetId_linkType: {
          sourceId,
          targetId,
          linkType: LinkType.RelatesTo,
        },
      },
      select: { id: true },
    })
  );
  return link.id;
}

export async function setLinkMetadata(
  linkId: string,
  metadata: Record<string, string | string[]>
): Promise<void> {
  await withDb((db) =>
    db.artifactLink.update({
      where: { id: linkId },
      data: { metadata },
      select: { id: true },
    })
  );
}

export async function runShippedEnqueue(
  migration = ENQUEUE_MIGRATION
): Promise<void> {
  const enqueue = readFileSync(
    join(
      import.meta.dirname,
      "..",
      "..",
      "..",
      "..",
      "..",
      "packages",
      "database",
      "prisma",
      "migrations",
      migration,
      "migration.sql"
    ),
    "utf8"
  );
  const client = new Client({ connectionString: keys().DATABASE_URL });
  await client.connect();
  try {
    await client.query(enqueue);
  } finally {
    await client.end();
  }
}

export async function createBranch(
  world: { organizationId: string },
  options: {
    branchName?: string;
    repositoryFullName?: string;
    repositoryId?: string;
  } = {}
): Promise<{ id: string; branchName: string }> {
  const branchName = options.branchName ?? `feat/iss13964-${v7()}`;
  const branch = await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId: world.organizationId,
        type: ArtifactType.Branch,
        name: branchName,
        status: BranchStatus.Open,
        branch: {
          create: {
            organizationId: world.organizationId,
            repositoryFullName: options.repositoryFullName ?? REPOSITORY,
            branchName,
            repositoryId: options.repositoryId ?? null,
          },
        },
      },
      select: { id: true },
    })
  );
  return { id: branch.id, branchName };
}
