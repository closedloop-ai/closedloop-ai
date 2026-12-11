import type {
  Artifact as ApiArtifact,
  DeploymentDetail as ApiDeploymentDetail,
  DeploymentArtifact,
} from "@repo/api/src/types/artifact";
import { ArtifactType as ApiArtifactType } from "@repo/api/src/types/artifact";
import {
  ArtifactType as DatabaseArtifactType,
  type Prisma,
} from "@repo/database";
import { sourceVisibleArtifactWhere } from "./github/source-access";

type DeploymentArtifactScalars = Pick<
  ApiArtifact,
  | "id"
  | "organizationId"
  | "projectId"
  | "name"
  | "slug"
  | "status"
  | "priority"
  | "assigneeId"
  | "dueDate"
  | "externalUrl"
  | "sortOrder"
  | "createdAt"
  | "createdById"
  | "updatedAt"
>;

type ArtifactWithDeploymentDetail = DeploymentArtifactScalars & {
  deployment: ApiDeploymentDetail | null;
};

export function deploymentArtifactToInfo(
  artifact: ArtifactWithDeploymentDetail
): DeploymentArtifact | null {
  const detail = artifact.deployment;
  if (!detail) {
    return null;
  }
  return {
    id: artifact.id,
    organizationId: artifact.organizationId,
    projectId: artifact.projectId,
    name: artifact.name,
    slug: artifact.slug,
    status: artifact.status,
    priority: artifact.priority,
    assigneeId: artifact.assigneeId,
    assignee: null,
    dueDate: artifact.dueDate,
    externalUrl: artifact.externalUrl,
    sortOrder: artifact.sortOrder,
    createdAt: artifact.createdAt,
    createdById: artifact.createdById,
    updatedAt: artifact.updatedAt,
    type: ApiArtifactType.Deployment,
    subtype: null,
    deployment: {
      environment: detail.environment,
      ref: detail.ref,
      sha: detail.sha,
      githubStatusUrl: detail.githubStatusUrl,
      githubDeploymentUrl: detail.githubDeploymentUrl,
      transient: detail.transient,
      production: detail.production,
      branchArtifactId: detail.branchArtifactId,
    },
  };
}

export function documentWhere<
  T extends Record<string, unknown> & {
    organizationId: string;
    AND?: Prisma.ArtifactWhereInput | Prisma.ArtifactWhereInput[];
  },
>(where: T) {
  const { AND: callerAnd, ...callerWhere } = where;
  return {
    ...callerWhere,
    type: DatabaseArtifactType.DOCUMENT,
    AND: [
      ...whereList(callerAnd),
      sourceVisibleArtifactWhere(where.organizationId),
    ],
  };
}

export function deploymentWhere<T extends Record<string, unknown>>(where: T) {
  return { ...where, type: DatabaseArtifactType.DEPLOYMENT };
}

function whereList(
  where: Prisma.ArtifactWhereInput | Prisma.ArtifactWhereInput[] | undefined
): Prisma.ArtifactWhereInput[] {
  if (where === undefined) {
    return [];
  }
  return Array.isArray(where) ? where : [where];
}
