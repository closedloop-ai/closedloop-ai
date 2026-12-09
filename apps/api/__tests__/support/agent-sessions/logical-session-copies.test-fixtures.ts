import { Harness } from "@repo/api/src/types/agent-component";
import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import {
  BranchParticipationKind,
  BranchStatus,
} from "@repo/api/src/types/branch";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-pr-link-metadata";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { Prisma, withDb } from "@repo/database";
import { v7 } from "uuid";

export type SeededTokenEvent = {
  id: string;
  cost: number;
  input: number;
  at?: Date;
};

export async function seedComputeTargetPair(
  organizationId: string,
  ownerId: string
): Promise<{ lower: string; higher: string }> {
  const [lower, higher] = (
    await Promise.all(
      ["a", "b"].map((label) =>
        withDb((db) =>
          db.computeTarget.create({
            data: {
              organizationId,
              userId: ownerId,
              machineName: `iss12817-${label}-${v7()}`,
              platform: "darwin",
            },
            select: { id: true },
          })
        )
      )
    )
  )
    .map((target) => target.id)
    .sort();
  if (!(lower && higher)) {
    throw new Error("seedComputeTargetPair created no compute targets");
  }
  return { lower, higher };
}

export async function seedSessionCopy(
  organizationId: string,
  ownerId: string,
  params: {
    computeTargetId: string;
    externalSessionId: string;
    startedAt: Date;
    cost: number;
    input: number;
    events: SeededTokenEvent[];
  }
): Promise<string> {
  return await withDb(async (db) => {
    const artifact = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.Session,
        name: `iss12817-${params.externalSessionId}`,
        status: SESSION_STATUS.INACTIVE,
        createdById: ownerId,
        assigneeId: ownerId,
      },
      select: { id: true },
    });
    await db.sessionDetail.create({
      data: {
        organizationId,
        artifactId: artifact.id,
        computeTargetId: params.computeTargetId,
        externalSessionId: params.externalSessionId,
        harness: Harness.Claude,
        sessionStartedAt: params.startedAt,
        sessionUpdatedAt: params.startedAt,
        lastActivityAt: params.startedAt,
        estimatedCost: new Prisma.Decimal(params.cost),
        inputTokens: BigInt(params.input),
      },
      select: { artifactId: true },
    });
    await db.agentSessionTokenEvent.createMany({
      data: params.events.map((event) => ({
        id: v7(),
        agentSessionId: artifact.id,
        externalEventId: event.id,
        model: "claude-opus-4",
        inputTokens: BigInt(event.input),
        estimatedCost: new Prisma.Decimal(event.cost),
        eventCreatedAt: event.at ?? params.startedAt,
      })),
    });
    return artifact.id;
  });
}

export async function seedBranchWrittenBy(
  organizationId: string,
  ownerId: string,
  sessionIds: readonly string[]
): Promise<string> {
  return await withDb(async (db) => {
    const branch = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.Branch,
        name: `iss12817-branch-${v7()}`,
        status: BranchStatus.Open,
        createdById: ownerId,
      },
      select: { id: true },
    });
    await db.branchDetail.create({
      data: {
        artifactId: branch.id,
        organizationId,
        repositoryFullName: "closedloop-ai/iss12817",
        branchName: `iss12817-${branch.id}`,
      },
      select: { artifactId: true },
    });
    await db.artifactLink.createMany({
      data: sessionIds.map((sourceId) => ({
        organizationId,
        sourceId,
        targetId: branch.id,
        linkType: LinkType.RelatesTo,
        branchParticipation: BranchParticipationKind.Wrote,
        metadata: { linkKind: SessionArtifactLinkKind.SessionBranch },
      })),
    });
    return branch.id;
  });
}
