import { LinkType } from "@repo/api/src/types/artifact";
import { Result, Status, type StatusCode } from "@repo/api/src/types/result";
import {
  type Artifact,
  ArtifactType,
  type DeploymentDetail,
  type Prisma,
  type TransactionClient,
  withDb,
} from "@repo/database";
import { deploymentWhere } from "@/lib/artifact-adapters";
import type { DeploymentState } from "./deployment-state";

export type ArtifactWithDeploymentDetail = Artifact & {
  deployment: DeploymentDetail | null;
};

export type RecordDeploymentInput = {
  organizationId: string;
  projectId: string | null;
  environment?: string | null;
  ref?: string | null;
  sha?: string | null;
  state: DeploymentState;
  externalUrl: string;
  githubStatusUrl?: string | null;
  githubDeploymentUrl?: string | null;
  transient?: boolean | null;
  production?: boolean | null;
  branchArtifactId?: string | null;
  title: string;
};

export type ListDeploymentsInput = {
  organizationId: string;
  projectId?: string;
  state?: string;
  limit?: number;
  cursor?: string;
};

const deploymentInclude = { deployment: true } as const;

const DEPLOYMENT_LIST_MAX_LIMIT = 100;

const RECORD_DEPLOYMENT_TX_TIMEOUT_MS = 15_000;

export const recordDeploymentTxOptions = {
  timeout: RECORD_DEPLOYMENT_TX_TIMEOUT_MS,
} as const;

function deploymentLockKey(
  organizationId: string,
  externalUrl: string
): string {
  return `deployment:${organizationId}:${externalUrl}`;
}

function buildDeploymentDetailCreate(
  input: RecordDeploymentInput
): Prisma.DeploymentDetailCreateWithoutArtifactInput {
  return {
    environment: input.environment ?? null,
    ref: input.ref ?? null,
    sha: input.sha ?? null,
    githubStatusUrl: input.githubStatusUrl ?? null,
    githubDeploymentUrl: input.githubDeploymentUrl ?? null,
    transient: input.transient ?? null,
    production: input.production ?? null,
    ...(input.branchArtifactId
      ? {
          branchArtifact: {
            connect: { id: input.branchArtifactId },
          },
        }
      : {}),
  };
}

function buildDeploymentDetailUpdate(
  input: RecordDeploymentInput
): Prisma.DeploymentDetailUpdateWithoutArtifactInput {
  const base: Prisma.DeploymentDetailUpdateWithoutArtifactInput = {
    environment: input.environment ?? null,
    ref: input.ref ?? null,
    sha: input.sha ?? null,
    githubStatusUrl: input.githubStatusUrl ?? null,
    githubDeploymentUrl: input.githubDeploymentUrl ?? null,
    transient: input.transient ?? null,
    production: input.production ?? null,
  };
  if (input.branchArtifactId !== undefined) {
    base.branchArtifact = input.branchArtifactId
      ? { connect: { id: input.branchArtifactId } }
      : { disconnect: true };
  }
  return base;
}

async function updateExistingDeployment(
  db: TransactionClient,
  artifactId: string,
  input: RecordDeploymentInput
): Promise<ArtifactWithDeploymentDetail> {
  const data: Prisma.ArtifactUpdateInput = {
    name: input.title,
    status: input.state,
    deployment: { update: buildDeploymentDetailUpdate(input) },
  };
  if (input.projectId) {
    data.project = { connect: { id: input.projectId } };
  }
  const updated = await db.artifact.update({
    where: { id: artifactId },
    data,
    include: deploymentInclude,
  });
  return updated;
}

async function createDeployment(
  db: TransactionClient,
  input: RecordDeploymentInput
): Promise<ArtifactWithDeploymentDetail> {
  const created = await db.artifact.create({
    data: {
      type: ArtifactType.DEPLOYMENT,
      organizationId: input.organizationId,
      projectId: input.projectId,
      name: input.title,
      status: input.state,
      externalUrl: input.externalUrl,
      deployment: { create: buildDeploymentDetailCreate(input) },
    },
    include: deploymentInclude,
  });
  return created;
}

function recordDeployment(
  input: RecordDeploymentInput
): Promise<Result<ArtifactWithDeploymentDetail, StatusCode>> {
  return withDb.tx(async (db) => {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${deploymentLockKey(
      input.organizationId,
      input.externalUrl
    )}))`;
    const existing = await db.artifact.findFirst({
      where: {
        organizationId: input.organizationId,
        type: ArtifactType.DEPLOYMENT,
        externalUrl: input.externalUrl,
      },
      select: { id: true },
    });
    if (existing) {
      return Result.ok(await updateExistingDeployment(db, existing.id, input));
    }
    return Result.ok(await createDeployment(db, input));
  }, recordDeploymentTxOptions);
}

async function findById(
  id: string,
  organizationId: string
): Promise<ArtifactWithDeploymentDetail | null> {
  const artifact = await withDb((db) =>
    db.artifact.findFirst({
      where: { id, organizationId, type: ArtifactType.DEPLOYMENT },
      include: deploymentInclude,
    })
  );
  return artifact;
}

async function list(
  options: ListDeploymentsInput
): Promise<ArtifactWithDeploymentDetail[]> {
  const { organizationId, projectId, state, limit, cursor } = options;
  const take = Math.min(
    limit ?? DEPLOYMENT_LIST_MAX_LIMIT,
    DEPLOYMENT_LIST_MAX_LIMIT
  );
  const artifacts = await withDb((db) =>
    db.artifact.findMany({
      where: {
        organizationId,
        type: ArtifactType.DEPLOYMENT,
        ...(projectId ? { projectId } : {}),
        ...(state ? { status: state } : {}),
      },
      include: deploymentInclude,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    })
  );
  return artifacts;
}

async function deleteDeployment(
  id: string,
  organizationId: string
): Promise<Result<void, StatusCode>> {
  const { count } = await withDb((db) =>
    db.artifact.deleteMany({
      where: { id, organizationId, type: ArtifactType.DEPLOYMENT },
    })
  );
  if (count === 0) {
    return Result.err(Status.NotFound);
  }
  return Result.ok(undefined);
}

async function findByExternalUrl(
  externalUrl: string,
  organizationId: string
): Promise<ArtifactWithDeploymentDetail | null> {
  const artifact = await withDb((db) =>
    db.artifact.findFirst({
      where: {
        organizationId,
        type: ArtifactType.DEPLOYMENT,
        externalUrl,
      },
      include: deploymentInclude,
    })
  );
  return artifact;
}

async function findLatestPreviewForDocument(
  documentId: string,
  organizationId: string
): Promise<ArtifactWithDeploymentDetail | null> {
  const branchLinks = await withDb((db) =>
    db.artifactLink.findMany({
      where: {
        organizationId,
        sourceId: documentId,
        linkType: LinkType.Produces,
        target: { type: ArtifactType.BRANCH },
      },
      select: { targetId: true },
    })
  );
  const branchIds = branchLinks.map((link) => link.targetId);
  if (branchIds.length === 0) {
    return null;
  }

  return await withDb((db) =>
    db.artifact.findFirst({
      where: deploymentWhere({
        organizationId,
        targetLinks: {
          some: {
            organizationId,
            sourceId: { in: branchIds },
            linkType: LinkType.Produces,
          },
        },
      }),
      include: deploymentInclude,
      orderBy: { createdAt: "desc" },
    })
  );
}

export const deploymentService = {
  recordDeployment,
  findById,
  list,
  delete: deleteDeployment,
  findByExternalUrl,
  findLatestPreviewForDocument,
};
