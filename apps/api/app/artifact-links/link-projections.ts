import type {
  ArtifactLink,
  ArtifactLinkBranchMeasurements,
  ArtifactLinkEndpoint,
  ArtifactLinkWithEndpoints,
} from "@repo/api/src/types/artifact";
import { normalizeArtifactSubtype } from "@repo/api/src/types/artifact";
import type { BranchProductEligibility } from "@repo/api/src/types/branch-product-eligibility";
import type {
  ChecksStatus,
  ReviewDecision,
} from "@repo/api/src/types/branch-view";
import type { JsonObject } from "@repo/api/src/types/common";
import type { GitHubPRState } from "@repo/api/src/types/github";
import type { BasicUser } from "@repo/api/src/types/user";
import type {
  Artifact as PrismaArtifact,
  ArtifactLink as PrismaArtifactLink,
} from "@repo/database";
import { withDb } from "@repo/database";
import type { BranchMeasurementEndpoint } from "@/app/branches/branch-endpoint-measurements";
import { branchProductEligibilityService } from "@/app/branches/branch-product-eligibility-service";
import { matchingGitHubPullRequestUrl } from "@/app/branches/branch-provider-fallback-service";
import { basicUserSelect } from "@/lib/db-utils";
import { sourceVisibleArtifactWhere } from "@/lib/github/source-access";
import { POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS } from "@/lib/postgres-bind-parameters";

export type ArtifactLinkRow = Pick<
  PrismaArtifactLink,
  | "id"
  | "organizationId"
  | "sourceId"
  | "targetId"
  | "linkType"
  | "metadata"
  | "createdAt"
>;

export const ARTIFACT_LINK_SELECT = {
  id: true,
  organizationId: true,
  sourceId: true,
  targetId: true,
  linkType: true,
  metadata: true,
  createdAt: true,
} as const satisfies Record<keyof ArtifactLinkRow, true>;

export type PrismaArtifactWithEndpointDetail = PrismaArtifact & {
  assignee: BasicUser | null;
  branch?:
    | (BranchMeasurementEndpoint["branch"] & {
        branchName: string;
        baseBranch: string | null;
        checksStatus: ChecksStatus | null;
        currentPullRequestDetail: {
          id: string;
          branchArtifactId: string | null;
          repositoryId: string | null;
          repositoryFullName: string | null;
          githubId: string | null;
          number: number;
          title: string | null;
          htmlUrl: string | null;
          body: string | null;
          prState: GitHubPRState;
          isDraft: boolean;
          reviewDecision: ReviewDecision | null;
          closedAt: Date | null;
          mergedAt: Date | null;
          mergeCommitSha: string | null;
          lastVerifiedAt: Date | null;
          lastRefreshAttemptAt: Date | null;
          isCurrent: boolean;
        } | null;
      })
    | null;
};

export type PrismaArtifactLinkWithArtifacts = PrismaArtifactLink & {
  source: PrismaArtifactWithEndpointDetail;
  target: PrismaArtifactWithEndpointDetail;
};

export const endpointInclude = {
  assignee: basicUserSelect,
  branch: {
    include: {
      currentPullRequestDetail: true,
    },
  },
} as const;

export const artifactLinkInclude = {
  source: { include: endpointInclude },
  target: { include: endpointInclude },
} as const;

export function toArtifactLink(link: ArtifactLinkRow): ArtifactLink {
  return {
    id: link.id,
    organizationId: link.organizationId,
    sourceId: link.sourceId,
    targetId: link.targetId,
    linkType: link.linkType,
    metadata: link.metadata as JsonObject | null,
    createdAt: link.createdAt,
  };
}

export function toArtifactLinkEndpoint(
  artifact: PrismaArtifactWithEndpointDetail,
  eligibilityById: ReadonlyMap<string, BranchProductEligibility>,
  measurementsById?: ReadonlyMap<string, ArtifactLinkBranchMeasurements>
): ArtifactLinkEndpoint {
  const productEligibility = eligibilityById.get(artifact.id);
  const measurements = measurementsById?.get(artifact.id);
  const hasCompatibilityProviderFallback = Boolean(
    matchingGitHubPullRequestUrl(artifact.branch?.currentPullRequestDetail)
  );
  return {
    ...artifact,
    ...(productEligibility && { productEligibility }),
    ...(hasCompatibilityProviderFallback && {
      hasCompatibilityProviderFallback: true,
    }),
    subtype: artifact.subtype
      ? normalizeArtifactSubtype(artifact.subtype)
      : null,
    branch: artifact.branch
      ? {
          branchName: artifact.branch.branchName,
          currentPullRequest: artifact.branch.currentPullRequestDetail
            ? {
                ...artifact.branch.currentPullRequestDetail,
                headBranch: artifact.branch.branchName,
                baseBranch: artifact.branch.baseBranch ?? "",
                headSha: artifact.branch.headSha,
                checksStatus: artifact.branch.checksStatus,
                ...(hasCompatibilityProviderFallback && {
                  hasCompatibilityProviderFallback: true,
                }),
              }
            : null,
          ...(measurements && { measurements }),
        }
      : null,
  };
}

export function toArtifactLinkWithEndpoints(
  link: PrismaArtifactLinkWithArtifacts,
  eligibilityById: ReadonlyMap<string, BranchProductEligibility>,
  measurementsById?: ReadonlyMap<string, ArtifactLinkBranchMeasurements>
): ArtifactLinkWithEndpoints {
  return {
    ...toArtifactLink(link),
    source: toArtifactLinkEndpoint(
      link.source,
      eligibilityById,
      measurementsById
    ),
    target: toArtifactLinkEndpoint(
      link.target,
      eligibilityById,
      measurementsById
    ),
  };
}

export function collectBranchEndpointIds(
  links: readonly PrismaArtifactLinkWithArtifacts[]
): string[] {
  return collectBranchEndpoints(links).map((endpoint) => endpoint.id);
}

export function collectBranchEndpoints(
  links: readonly PrismaArtifactLinkWithArtifacts[]
): BranchMeasurementEndpoint[] {
  const endpoints = new Map<string, BranchMeasurementEndpoint>();
  for (const link of links) {
    for (const { id, organizationId, type, branch } of [
      link.source,
      link.target,
    ]) {
      if (branch && !endpoints.has(id)) {
        endpoints.set(id, { id, organizationId, type, branch });
      }
    }
  }
  return [...endpoints.values()];
}

const ENDPOINT_FIXED_BIND_PARAMETERS = 8;

export const ENDPOINT_ID_CHUNK_SIZE =
  POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS - ENDPOINT_FIXED_BIND_PARAMETERS;

export async function hydrateLinksWithEndpoints(
  organizationId: string,
  links: readonly ArtifactLink[]
): Promise<ArtifactLinkWithEndpoints[]> {
  if (links.length === 0) {
    return [];
  }

  const endpointIds = new Set<string>();
  for (const link of links) {
    endpointIds.add(link.sourceId);
    endpointIds.add(link.targetId);
  }

  const artifacts = await fetchEndpointArtifacts(
    organizationId,
    Array.from(endpointIds)
  );

  const branchArtifactIds = artifacts
    .filter((artifact) => artifact.branch)
    .map((artifact) => artifact.id);
  const eligibilityById = await branchProductEligibilityService.findByIds(
    organizationId,
    branchArtifactIds
  );

  const endpointById = new Map<string, ArtifactLinkEndpoint>();
  for (const artifact of artifacts) {
    endpointById.set(
      artifact.id,
      toArtifactLinkEndpoint(artifact, eligibilityById)
    );
  }

  const out: ArtifactLinkWithEndpoints[] = [];
  for (const link of links) {
    const source = endpointById.get(link.sourceId);
    const target = endpointById.get(link.targetId);
    if (source && target) {
      out.push({ ...link, source, target });
    }
  }
  return out;
}

async function fetchEndpointArtifacts(
  organizationId: string,
  endpointIds: readonly string[]
): Promise<PrismaArtifactWithEndpointDetail[]> {
  const artifacts: PrismaArtifactWithEndpointDetail[] = [];
  for (
    let start = 0;
    start < endpointIds.length;
    start += ENDPOINT_ID_CHUNK_SIZE
  ) {
    const idChunk = endpointIds.slice(start, start + ENDPOINT_ID_CHUNK_SIZE);
    const rows = await withDb((db) =>
      db.artifact.findMany({
        where: {
          id: { in: idChunk },
          organizationId,
          AND: [sourceVisibleArtifactWhere(organizationId)],
        },
        include: endpointInclude,
      })
    );
    artifacts.push(...(rows as PrismaArtifactWithEndpointDetail[]));
  }
  return artifacts;
}
