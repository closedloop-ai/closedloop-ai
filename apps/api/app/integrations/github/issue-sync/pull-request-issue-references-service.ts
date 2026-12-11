import { LinkType } from "@repo/api/src/types/artifact";
import { GitHubIssueRelationLane } from "@repo/api/src/types/github-issue-sync";
import {
  GitHubInstallationStatus,
  type GitHubSyncRequest,
  type Prisma,
  withDb,
} from "@repo/database";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import {
  readPullRequestClosingIssueReferences,
  readPullRequestIssueReferenceWebhook,
} from "@repo/github/pull-request-issue-references";
import { z } from "zod";
import { acquireInstallationClient } from "@/lib/github/installation-client";
import { sourceVisibleIssueMirrorWhere } from "@/lib/github/source-access";
import { readGitHubSourcePullRequestReferences } from "@/lib/github/source-pull-request-identity";
import { checkpointClaim, claimLeaseFence, holdClaim } from "./claim-fence";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncRequestReason } from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";

export const githubPullRequestIssueReferencesService = {
  enqueue(rawSignedPayload: unknown): Promise<string | null> {
    const hint = readPullRequestIssueReferenceWebhook(rawSignedPayload);
    if (!hint) {
      return Promise.resolve(null);
    }
    return withDb.tx(async (db) => {
      const repository = await db.gitHubInstallationRepository.findFirst({
        where: {
          githubRepoId: hint.githubRepoId,
          removedAt: null,
          installation: {
            installationId: hint.installationId,
            status: GitHubInstallationStatus.ACTIVE,
            organization: { githubIssueSyncConfig: { enabled: true } },
          },
        },
        select: {
          id: true,
          installation: { select: { organizationId: true } },
        },
      });
      if (!repository?.installation.organizationId) {
        return null;
      }
      const organizationId = repository.installation.organizationId;
      await githubSyncRequestQueue.enqueueLatest(organizationId, {
        subjectKey: repository.id,
        operationKey: `pull-request-issues:${hint.pullRequestNodeId}`,
        kind: GitHubSyncWorkKind.PullRequestIssueReferences,
        payload: {
          repositoryId: repository.id,
          pullRequestNodeId: hint.pullRequestNodeId,
          pullRequestUrl: hint.pullRequestUrl,
        },
      });
      return organizationId;
    });
  },
  async execute(claim: GitHubSyncRequest): Promise<void> {
    const input = requestSchema.parse(claim.payload);
    const repository = await readRepository(
      claim.organizationId,
      input.repositoryId
    );
    if (!repository) {
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.RepositoryUnavailable,
        300
      );
      return;
    }
    if (!input.oldComplete) {
      await refreshPreviousReferences(claim, input);
      return;
    }
    const acquired = await acquireInstallationClient(
      repository.installation.installationId
    );
    if (acquired.status !== GitHubProviderResultStatus.Success) {
      await githubSyncRequestQueue.reschedule(claim, acquired.status);
      return;
    }
    const result = await readPullRequestClosingIssueReferences(
      acquired.value,
      input.pullRequestNodeId,
      input.after
    );
    if (result.status !== GitHubProviderResultStatus.Success) {
      await githubSyncRequestQueue.reschedule(
        claim,
        result.status,
        "retryAfterSeconds" in result
          ? (result.retryAfterSeconds ?? undefined)
          : undefined
      );
      return;
    }
    if (
      String(result.value.repository.databaseId) !== repository.githubRepoId
    ) {
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.PullRequestRepositoryChanged,
        300
      );
      return;
    }
    await withDb.tx(async (db) => {
      if (
        !(
          (await lockClaim(db, claim)) &&
          (await readRepository(claim.organizationId, input.repositoryId))
        )
      ) {
        return;
      }
      const issues = result.value.closingIssuesReferences.nodes;
      const repositories = await db.gitHubInstallationRepository.findMany({
        where: {
          githubRepoId: {
            in: [
              ...new Set(
                issues.map((issue) => String(issue.repository.databaseId))
              ),
            ],
          },
          removedAt: null,
          installation: {
            organizationId: claim.organizationId,
            status: GitHubInstallationStatus.ACTIVE,
          },
        },
        select: { id: true, githubRepoId: true },
      });
      const byProviderRepo = new Map(
        repositories.map((repo) => [repo.githubRepoId, repo.id])
      );
      const eligible = issues.flatMap((issue) => {
        const repositoryId = byProviderRepo.get(
          String(issue.repository.databaseId)
        );
        return repositoryId ? [{ issue, repositoryId }] : [];
      });
      const mirrors = await db.gitHubIssueMirror.findMany({
        where: {
          organizationId: claim.organizationId,
          artifact: { organizationId: claim.organizationId },
          nodeId: { in: eligible.map((row) => row.issue.id) },
          AND: [sourceVisibleIssueMirrorWhere(claim.organizationId)],
        },
        select: { nodeId: true, artifactId: true, repositoryId: true },
      });
      await enqueueRelationRefreshes(claim.organizationId, mirrors);
      const mirroredByNode = new Map(
        mirrors.map((mirror) => [mirror.nodeId, mirror])
      );
      const imports = eligible.filter(
        ({ issue, repositoryId }) =>
          mirroredByNode.get(issue.id)?.repositoryId !== repositoryId
      );
      await githubSyncRequestQueue.enqueueLatestMany(
        claim.organizationId,
        imports.map(({ issue, repositoryId }) => ({
          subjectKey: repositoryId,
          operationKey: `issue-refresh:${issue.id}`,
          kind: GitHubSyncWorkKind.Issue,
          payload: { repositoryId, issueNumber: issue.number },
        }))
      );
      if (result.value.closingIssuesReferences.pageInfo.hasNextPage) {
        await checkpoint(db, claim, {
          ...input,
          after:
            result.value.closingIssuesReferences.pageInfo.endCursor ??
            undefined,
        });
      } else {
        await githubSyncRequestQueue.settle(claim);
      }
    });
  },
};

function readRepository(organizationId: string, repositoryId: string) {
  return withDb((db) =>
    db.gitHubInstallationRepository.findFirst({
      where: {
        id: repositoryId,
        removedAt: null,
        installation: {
          organizationId,
          status: GitHubInstallationStatus.ACTIVE,
          organization: { githubIssueSyncConfig: { enabled: true } },
        },
      },
      include: { installation: true },
    })
  );
}

function refreshPreviousReferences(claim: GitHubSyncRequest, input: Request) {
  return withDb.tx(async (db) => {
    if (
      !(
        (await lockClaim(db, claim)) &&
        (await readRepository(claim.organizationId, input.repositoryId))
      )
    ) {
      return;
    }
    const native = await readGitHubSourcePullRequestReferences(
      db,
      claim.organizationId,
      [input.pullRequestUrl]
    );
    const targetIds = [
      ...new Set(
        native
          .flatMap((pr) => [pr.artifactId, pr.branchArtifactId])
          .filter((id): id is string => Boolean(id))
      ),
    ];
    const mirrors = await db.gitHubIssueMirror.findMany({
      where: {
        organizationId: claim.organizationId,
        artifact: { organizationId: claim.organizationId },
        AND: [sourceVisibleIssueMirrorWhere(claim.organizationId)],
        ...(input.oldAfter ? { id: { gt: input.oldAfter } } : {}),
        OR: [
          {
            artifact: {
              organizationId: claim.organizationId,
              sourceLinks: {
                some: {
                  organizationId: claim.organizationId,
                  linkType: LinkType.RelatesTo,
                  targetId: { in: targetIds },
                  target: { organizationId: claim.organizationId },
                },
              },
            },
          },
          {
            relations: {
              path: ["closingPullRequests", "nodes"],
              array_contains: [{ id: input.pullRequestNodeId }],
            },
          },
          {
            relations: {
              path: ["closingPullRequests", "nodes"],
              array_contains: [{ url: input.pullRequestUrl }],
            },
          },
        ],
      },
      orderBy: { id: "asc" },
      take: PREVIOUS_REFERENCE_PAGE_SIZE + 1,
      select: { id: true, artifactId: true, repositoryId: true },
    });
    const page = mirrors.slice(0, PREVIOUS_REFERENCE_PAGE_SIZE);
    await enqueueRelationRefreshes(claim.organizationId, page);
    await checkpoint(db, claim, {
      ...input,
      oldComplete: mirrors.length <= PREVIOUS_REFERENCE_PAGE_SIZE,
      ...(page.length ? { oldAfter: page.at(-1)?.id } : {}),
    });
  });
}

function enqueueRelationRefreshes(
  organizationId: string,
  mirrors: readonly { artifactId: string; repositoryId: string }[]
) {
  return githubSyncRequestQueue.enqueueLatestMany(
    organizationId,
    mirrors.flatMap((mirror) =>
      Object.values(GitHubIssueRelationLane).map((lane) => ({
        subjectKey: mirror.repositoryId,
        operationKey: `issue-relations:${mirror.artifactId}:${lane}`,
        kind: GitHubSyncWorkKind.IssueRelations,
        payload: { artifactId: mirror.artifactId, lane, nodes: [] },
      }))
    )
  );
}

function lockClaim(db: Prisma.TransactionClient, claim: GitHubSyncRequest) {
  return holdClaim(db, claim, claimLeaseFence);
}
function checkpoint(
  db: Prisma.TransactionClient,
  claim: GitHubSyncRequest,
  input: Request
) {
  return checkpointClaim(db, claim, claimLeaseFence, input);
}
const requestSchema = z.object({
  repositoryId: z.uuid(),
  pullRequestNodeId: z.string().min(1),
  pullRequestUrl: z.url(),
  after: z.string().optional(),
  oldAfter: z.uuid().optional(),
  oldComplete: z.boolean().default(false),
});
type Request = z.infer<typeof requestSchema>;
const PREVIOUS_REFERENCE_PAGE_SIZE = 25;
