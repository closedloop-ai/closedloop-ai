import {
  ArtifactSubtype,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";

export const PULL_REQUEST_LABEL_SOURCE_SELECT = {
  projectId: true,
  targetLinks: {
    where: {
      linkType: LinkType.Produces,
      source: { type: ArtifactType.Document },
    },
    select: {
      sourceId: true,
      source: {
        select: {
          subtype: true,
          targetLinks: {
            where: {
              linkType: LinkType.Produces,
              source: { type: ArtifactType.Document },
            },
            select: { sourceId: true },
            orderBy: { createdAt: "asc" },
            take: 1,
          },
        },
      },
    },
    orderBy: { createdAt: "asc" },
    take: 1,
  },
} as const;

export type PullRequestLabelSourceRow = {
  projectId: string | null;
  targetLinks: {
    sourceId: string;
    source: {
      subtype: string | null;
      targetLinks: { sourceId: string }[];
    } | null;
  }[];
};

export type ResolvedPullRequestLabelSource = {
  projectId: string;
  artifactId: string;
  linkOwnerArtifactId: string;
};

export function resolvePullRequestLabelSource(detail: {
  artifact?: PullRequestLabelSourceRow | null;
  branchArtifact?: PullRequestLabelSourceRow | null;
}): ResolvedPullRequestLabelSource | null {
  const linked = detail.branchArtifact?.targetLinks[0]
    ? detail.branchArtifact
    : detail.artifact;
  const link = linked?.targetLinks[0];
  const projectId = linked?.projectId ?? null;
  if (!(link && projectId)) {
    return null;
  }
  return {
    projectId,
    artifactId: labelSourceFromLinkOwner(link),
    linkOwnerArtifactId: link.sourceId,
  };
}

function labelSourceFromLinkOwner(link: {
  sourceId: string;
  source: {
    subtype: string | null;
    targetLinks: { sourceId: string }[];
  } | null;
}): string {
  if (link.source?.subtype !== ArtifactSubtype.ImplementationPlan) {
    return link.sourceId;
  }
  return link.source.targetLinks[0]?.sourceId ?? link.sourceId;
}
