import { LinkType } from "@repo/api/src/types/artifact";
import type { GitHubIssueRelationLane } from "@repo/api/src/types/github-issue-sync";
import type { Prisma } from "@repo/database";
import { issueRelationNativeTargets } from "@repo/github/issue-relation-targets";
import { chunksOf } from "@/lib/chunks-of";
import { readGitHubSourcePullRequestReferences } from "@/lib/github/source-pull-request-identity";
import {
  gitHubIssueLinkEdgeKey,
  readGitHubIssueLinkOwnership,
  retractGitHubIssueLinkOwnership,
  writeGitHubIssueOwnedLink,
} from "./issue-hierarchy-projection";

export async function projectGitHubIssueRelations(
  tx: Prisma.TransactionClient,
  organizationId: string,
  artifactId: string,
  nodeId: string,
  lane: GitHubIssueRelationLane,
  nodes: Prisma.JsonObject[],
  options?: { offset: number; limit: number; retractAfter?: string }
) {
  const targets = issueRelationNativeTargets(lane, nodes);
  const native = await readNativeRelationReferences(
    tx,
    organizationId,
    lane,
    targets
  );
  const ownerKey = `${nodeId}:relation:${lane}`;
  const desired = new Set<string>();
  const entries = [...native].filter(([targetId]) => targetId !== artifactId);
  for (const [targetId] of entries) {
    desired.add(
      gitHubIssueLinkEdgeKey(artifactId, targetId, LinkType.RelatesTo)
    );
  }
  const offset = options?.offset ?? 0;
  const end = options
    ? Math.min(entries.length, offset + options.limit)
    : entries.length;
  for (const [targetId, provenance] of entries.slice(offset, end)) {
    if (targetId === artifactId) {
      continue;
    }
    const edge = {
      sourceId: artifactId,
      targetId,
      linkType: LinkType.RelatesTo,
    };
    desired.add(
      gitHubIssueLinkEdgeKey(edge.sourceId, edge.targetId, edge.linkType)
    );
    if (
      (await writeGitHubIssueOwnedLink(
        organizationId,
        edge,
        ownerKey,
        provenance
      )) !== true
    ) {
      throw new Error("Native relation projection conflict");
    }
  }
  if (options && end < entries.length) {
    return { nextOffset: end };
  }
  const existing = await tx.artifactLink.findMany({
    where: {
      organizationId,
      OR: [{ sourceId: artifactId }, { targetId: artifactId }],
      ...(options?.retractAfter ? { id: { gt: options.retractAfter } } : {}),
    },
    ...(options
      ? { orderBy: { id: "asc" as const }, take: options.limit + 1 }
      : {}),
  });
  const batch = options ? existing.slice(0, options.limit) : existing;
  for (const link of batch) {
    if (
      !desired.has(
        gitHubIssueLinkEdgeKey(link.sourceId, link.targetId, link.linkType)
      ) &&
      Object.hasOwn(
        readGitHubIssueLinkOwnership(link.metadata).owners,
        ownerKey
      )
    ) {
      await retractGitHubIssueLinkOwnership(organizationId, link.id, ownerKey);
    }
  }
  if (options && existing.length > options.limit) {
    return {
      nextOffset: entries.length,
      nextRetractionAfter: batch.at(-1)?.id,
    };
  }
  return {};
}

function addNativeReference(
  native: Map<string, Prisma.JsonObject>,
  artifactId: string,
  reference: Prisma.JsonObject
) {
  const previous = native.get(artifactId);
  const references = Array.isArray(previous?.references)
    ? previous.references
    : [];
  native.set(artifactId, { references: [...references, reference] });
}

async function readNativeRelationReferences(
  tx: Prisma.TransactionClient,
  organizationId: string,
  lane: GitHubIssueRelationLane,
  targets: ReturnType<typeof issueRelationNativeTargets>
) {
  const native = new Map<string, Prisma.JsonObject>();
  const prs = await readGitHubSourcePullRequestReferences(
    tx,
    organizationId,
    targets.pullRequestUrls,
    true
  );
  for (const pr of prs) {
    addNativeReference(native, pr.artifactId ?? pr.branchArtifactId, {
      lane,
      url: pr.htmlUrl,
    });
  }
  for (const batch of chunksOf(targets.branches, 100)) {
    const matches = await tx.branchDetail.findMany({
      where: { artifact: { organizationId }, OR: batch },
      select: { artifactId: true, repositoryFullName: true, branchName: true },
    });
    for (const branch of matches) {
      addNativeReference(native, branch.artifactId, {
        lane,
        repositoryFullName: branch.repositoryFullName,
        branchName: branch.branchName,
      });
    }
  }
  for (const batch of chunksOf(targets.commits, 100)) {
    const matches = await tx.commitDetail.findMany({
      where: {
        branch: { organizationId },
        OR: batch.map(({ repositoryFullName, sha }) => ({
          repositoryFullName,
          sha,
        })),
      },
      select: { branchArtifactId: true, repositoryFullName: true, sha: true },
    });
    for (const commit of matches) {
      addNativeReference(native, commit.branchArtifactId, {
        lane,
        repositoryFullName: commit.repositoryFullName,
        commitSha: commit.sha,
      });
    }
  }
  return native;
}
