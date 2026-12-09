import { LinkType } from "@repo/api/src/types/artifact";
import {
  type GitHubIssueHierarchyLane,
  GitHubIssueMetadataCommandKind,
} from "@repo/api/src/types/github-issue-sync";
import { Status } from "@repo/api/src/types/result";
import {
  type ArtifactLink,
  type GitHubSyncRequest,
  type Prisma,
  withDb,
} from "@repo/database";
import { issueHierarchyRelationships } from "@repo/github/issue-hierarchy";
import { artifactLinksService } from "@/app/artifact-links/service";
import { blockedDependentUnblockService } from "@/app/documents/blocked-dependent-unblock-service";
import { chunksOf } from "@/lib/chunks-of";
import { mapWithDbConcurrency } from "@/lib/db-fanout";
import { readGitHubSourcePullRequestReferences } from "@/lib/github/source-pull-request-identity";
import { jsonObjectSchema, parseJsonObject } from "@/lib/json-schema";
import { claimLeaseFence } from "./claim-fence";
import { GitHubSyncRequestReason } from "./sync-request-reasons";

export const githubIssueHierarchyProjection = {
  async project(
    organizationId: string,
    issue: { artifactId: string; nodeId: string; url: string },
    lane: GitHubIssueHierarchyLane,
    nodes: Prisma.JsonObject[],
    options?: {
      offset: number;
      limit: number;
      retractAfter?: string;
      claim: GitHubSyncRequest;
    }
  ): Promise<GitHubHierarchyProjection> {
    const relationships = issueHierarchyRelationships(
      issue.nodeId,
      lane,
      nodes
    );
    const nodeIds = [
      ...new Set(
        relationships.flatMap((row) => [row.sourceNodeId, row.targetNodeId])
      ),
    ];
    const mappings = new Map<string, string>([
      [issue.nodeId, issue.artifactId],
    ]);
    const mappedPages = await mapWithDbConcurrency(
      chunksOf(nodeIds, 500),
      (ids) =>
        withDb((db) =>
          db.gitHubIssueMirror.findMany({
            where: {
              organizationId,
              host: "github.com",
              nodeId: { in: ids },
              artifact: { organizationId },
            },
            select: { nodeId: true, artifactId: true },
          })
        )
    );
    for (const row of mappedPages.flat()) {
      mappings.set(row.nodeId, row.artifactId);
    }
    await resolveExistingPullRequests(organizationId, nodes, mappings);
    const unresolvedNodeIds = nodeIds.filter((id) => !mappings.has(id));
    const ownerKey = `${issue.nodeId}:${lane}`;
    const desired = desiredEdges(relationships, mappings);
    const offset = options?.offset ?? 0;
    const end = options
      ? Math.min(relationships.length, offset + options.limit)
      : relationships.length;
    for (const row of relationships.slice(offset, end)) {
      const sourceId = mappings.get(row.sourceNodeId);
      const targetId = mappings.get(row.targetNodeId);
      if (!(sourceId && targetId) || sourceId === targetId) {
        continue;
      }
      const linkType = relationshipLinkType(row.kind);
      desired.add(edgeKey(sourceId, targetId, linkType));
      const result = await ensureLink(
        organizationId,
        { sourceId, targetId, linkType },
        ownerKey,
        { lane, kind: row.kind, issueNodeId: issue.nodeId, url: issue.url },
        options?.claim
      );
      if (!result) {
        return {
          projected: false,
          unresolvedNodeIds: [],
          reason: "native_hierarchy_conflict",
        };
      }
    }
    if (options && end < relationships.length) {
      return { projected: false, unresolvedNodeIds, nextOffset: end };
    }
    if (unresolvedNodeIds.length) {
      return {
        projected: false,
        unresolvedNodeIds,
        reason: GitHubSyncRequestReason.RelatedIssueImportPending,
      };
    }
    const existing = await withDb((db) =>
      db.artifactLink.findMany({
        where: {
          organizationId,
          OR: [{ sourceId: issue.artifactId }, { targetId: issue.artifactId }],
          ...(options?.retractAfter
            ? { id: { gt: options.retractAfter } }
            : {}),
        },
        ...(options
          ? { orderBy: { id: "asc" as const }, take: options.limit + 1 }
          : {}),
      })
    );
    const batch = options ? existing.slice(0, options.limit) : existing;
    await retractUndesiredLinks(
      organizationId,
      batch,
      desired,
      ownerKey,
      options?.claim
    );
    if (options && existing.length > options.limit) {
      return {
        projected: false,
        unresolvedNodeIds: [],
        nextOffset: relationships.length,
        nextRetractionAfter: batch.at(-1)?.id,
      };
    }
    return { projected: true, unresolvedNodeIds: [] };
  },
};

async function ensureLink(
  organizationId: string,
  edge: { sourceId: string; targetId: string; linkType: LinkType },
  ownerKey: string,
  provenance: Prisma.JsonObject,
  claim?: GitHubSyncRequest
) {
  const result = await writeLink(
    organizationId,
    edge,
    ownerKey,
    provenance,
    claim
  );
  if (result === Status.Conflict) {
    return (
      (await writeLink(organizationId, edge, ownerKey, provenance, claim)) ===
      true
    );
  }
  return result === true;
}

async function writeLink(
  organizationId: string,
  edge: { sourceId: string; targetId: string; linkType: LinkType },
  ownerKey: string,
  provenance: Prisma.JsonObject,
  claim?: GitHubSyncRequest
) {
  const written = await withDb.tx(async (db) => {
    const renewedAt = claim ? await lockProjectionClaim(db, claim) : null;
    if (claim && !renewedAt) {
      return { outcome: false as const, renewedAt };
    }
    const outcome = await writeLockedLink(
      db,
      organizationId,
      edge,
      ownerKey,
      provenance
    );
    return { outcome, renewedAt };
  });
  if (claim && written.renewedAt && written.outcome !== Status.Conflict) {
    claim.claimedAt = written.renewedAt;
  }
  return written.outcome;
}

async function writeLockedLink(
  db: Prisma.TransactionClient,
  organizationId: string,
  edge: { sourceId: string; targetId: string; linkType: LinkType },
  ownerKey: string,
  provenance: Prisma.JsonObject
) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`github-hierarchy:${organizationId}:${edgeKey(edge.sourceId, edge.targetId, edge.linkType)}`}, 0::bigint))`;
  const existing = await db.artifactLink.findFirst({
    where: { organizationId, ...edge },
  });
  const retained = parseJsonObject(existing?.metadata) ?? {};
  const ownership = readOwnership(retained);
  const metadata = {
    ...retained,
    githubIssueHierarchy: {
      humanOwned:
        ownership.humanOwned ||
        Boolean(existing && !Object.keys(ownership.owners).length),
      owners: { ...ownership.owners, [ownerKey]: provenance },
    },
  };
  if (existing) {
    await db.artifactLink.updateMany({
      where: { id: existing.id, organizationId },
      data: { metadata },
    });
    return true as const;
  }
  const created = await artifactLinksService.createLink(organizationId, {
    ...edge,
    metadata: jsonObjectSchema.parse(metadata),
  });
  return created.ok ? (true as const) : created.error;
}

async function retractOwnership(
  organizationId: string,
  linkId: string,
  ownerKey: string,
  claim?: GitHubSyncRequest
) {
  const retracted = await withDb.tx(async (db) => {
    const renewedAt = claim ? await lockProjectionClaim(db, claim) : null;
    if (claim && !renewedAt) {
      return { removed: null, renewedAt };
    }
    const removed = await retractLockedOwnership(
      db,
      organizationId,
      linkId,
      ownerKey
    );
    return { removed, renewedAt };
  });
  if (claim && retracted.renewedAt) {
    claim.claimedAt = retracted.renewedAt;
  }
  const { removed } = retracted;
  if (removed) {
    await blockedDependentUnblockService.resolveBlocksForRemovedEdges({
      organizationId,
      dependentIds: removed.unblockCandidateIds,
    });
  }
}

async function retractLockedOwnership(
  db: Prisma.TransactionClient,
  organizationId: string,
  linkId: string,
  ownerKey: string
) {
  const existing = await db.artifactLink.findFirst({
    where: { id: linkId, organizationId },
  });
  if (!existing) {
    return null;
  }
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`github-hierarchy:${organizationId}:${edgeKey(existing.sourceId, existing.targetId, existing.linkType)}`}, 0::bigint))`;
  const latest = await db.artifactLink.findFirst({
    where: { id: linkId, organizationId },
  });
  if (!latest) {
    return null;
  }
  const retained = parseJsonObject(latest.metadata) ?? {};
  const ownership = readOwnership(retained);
  const owners = Object.fromEntries(
    Object.entries(ownership.owners).filter(([key]) => key !== ownerKey)
  );
  const otherMetadata = Object.fromEntries(
    Object.entries(retained).filter(([key]) => key !== "githubIssueHierarchy")
  );
  if (
    Object.keys(owners).length ||
    ownership.humanOwned ||
    Object.keys(otherMetadata).length
  ) {
    await db.artifactLink.updateMany({
      where: { id: linkId, organizationId },
      data: {
        metadata: {
          ...otherMetadata,
          githubIssueHierarchy: { humanOwned: ownership.humanOwned, owners },
        },
      },
    });
    return null;
  }
  return artifactLinksService.deleteLink(linkId, organizationId);
}

function readOwnership(raw: unknown) {
  const metadata = parseJsonObject(raw);
  const ownership = parseJsonObject(metadata?.githubIssueHierarchy);
  return {
    humanOwned: ownership?.humanOwned === true,
    owners: parseJsonObject(ownership?.owners) ?? {},
  };
}

function edgeKey(sourceId: string, targetId: string, linkType: LinkType) {
  return `${sourceId}:${targetId}:${linkType}`;
}

function relationshipLinkType(
  kind: ReturnType<typeof issueHierarchyRelationships>[number]["kind"]
) {
  if (kind === GitHubIssueMetadataCommandKind.Parent) {
    return LinkType.Produces;
  }
  if (kind === GitHubIssueMetadataCommandKind.BlockedBy) {
    return LinkType.Blocks;
  }
  return LinkType.RelatesTo;
}

async function resolveExistingPullRequests(
  organizationId: string,
  nodes: Prisma.JsonObject[],
  mappings: Map<string, string>
) {
  const records = nodes
    .flatMap((row) => [
      row,
      parseJsonObject(row.canonical),
      parseJsonObject(row.duplicate),
    ])
    .filter((row): row is Prisma.JsonObject => Boolean(row));
  const references = records.filter(
    (row) =>
      row.__typename === "PullRequest" &&
      typeof row.id === "string" &&
      typeof row.url === "string"
  );
  const urls = references.flatMap((row) =>
    typeof row.url === "string" ? [row.url] : []
  );
  const matches = await withDb((db) =>
    readGitHubSourcePullRequestReferences(db, organizationId, urls)
  );
  for (const match of matches) {
    const source = references.find((row) => row.url === match.htmlUrl);
    if (typeof source?.id === "string") {
      mappings.set(source.id, match.artifactId ?? match.branchArtifactId);
    }
  }
}

export {
  edgeKey as gitHubIssueLinkEdgeKey,
  readOwnership as readGitHubIssueLinkOwnership,
  retractOwnership as retractGitHubIssueLinkOwnership,
  writeLink as writeGitHubIssueOwnedLink,
};

async function lockProjectionClaim(
  db: Prisma.TransactionClient,
  claim: GitHubSyncRequest
) {
  const now = new Date();
  const owned = await db.gitHubSyncRequest.updateMany({
    where: claimLeaseFence(claim),
    data: { claimedAt: now },
  });
  return owned.count ? now : null;
}

type GitHubHierarchyProjection = {
  projected: boolean;
  unresolvedNodeIds: string[];
  reason?: string;
  nextOffset?: number;
  nextRetractionAfter?: string;
};

function desiredEdges(
  relationships: ReturnType<typeof issueHierarchyRelationships>,
  mappings: Map<string, string>
) {
  const desired = new Set<string>();
  for (const row of relationships) {
    const sourceId = mappings.get(row.sourceNodeId);
    const targetId = mappings.get(row.targetNodeId);
    if (sourceId && targetId && sourceId !== targetId) {
      desired.add(edgeKey(sourceId, targetId, relationshipLinkType(row.kind)));
    }
  }
  return desired;
}

async function retractUndesiredLinks(
  organizationId: string,
  batch: ArtifactLink[],
  desired: Set<string>,
  ownerKey: string,
  claim?: GitHubSyncRequest
) {
  for (const row of batch) {
    if (
      !desired.has(edgeKey(row.sourceId, row.targetId, row.linkType)) &&
      Object.hasOwn(readOwnership(row.metadata).owners, ownerKey)
    ) {
      await retractOwnership(organizationId, row.id, ownerKey, claim);
    }
  }
}
