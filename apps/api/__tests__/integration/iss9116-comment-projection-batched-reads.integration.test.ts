import { randomUUID } from "node:crypto";
import { CommentBodyFormat } from "@repo/api/src/types/comment-thread-dto";
import { GitHubPRState } from "@repo/api/src/types/github";
import { keys } from "@repo/database/keys";
import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@repo/database")>();
  const { countingWithDb } = await import(
    "@/__tests__/support/prisma-statement-counter"
  );
  return { ...actual, withDb: countingWithDb(actual) };
});

import { ArtifactType, GitHubCommentThreadKind, withDb } from "@repo/database";
import {
  occurrences,
  startCounting,
} from "@/__tests__/support/prisma-statement-counter";
import { upsertGitHubReviewCommentThread } from "@/app/comments/service/github/github-projection";
import { softDeleteGitHubCommentRowsByRemoteId } from "@/app/comments/service/github/github-projection-delete";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestUser,
} from "../utils/db-helpers";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const REPOSITORY = "acme/iss9116-comments";

const SCOPE_CHECK_STATEMENTS_PER_UPSERT = 1;

async function seedPullRequestScope() {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);
  const branchArtifactId = randomUUID();
  await withDb((db) =>
    db.artifact.create({
      data: {
        id: branchArtifactId,
        organizationId,
        type: ArtifactType.BRANCH,
        name: "feat/iss9116-comments",
        status: GitHubPRState.Open,
        branch: {
          create: {
            organizationId,
            repositoryFullName: REPOSITORY,
            branchName: "feat/iss9116-comments",
          },
        },
      },
      select: { id: true },
    })
  );
  const pullRequestDetail = await withDb((db) =>
    db.pullRequestDetail.create({
      data: {
        organizationId,
        branchArtifactId,
        repositoryFullName: REPOSITORY,
        githubId: `PR_iss9116_comments_${randomUUID()}`,
        number: 1,
        title: "Comment projection scope",
        htmlUrl: `https://github.com/${REPOSITORY}/pull/1`,
        prState: GitHubPRState.Open,
        isCurrent: true,
      },
      select: { id: true },
    })
  );
  return {
    organizationId,
    branchArtifactId,
    pullRequestDetailId: pullRequestDetail.id,
    userId: user.id,
  };
}

function reviewComment(
  scope: {
    organizationId: string;
    branchArtifactId: string;
    pullRequestDetailId: string;
    userId: string;
  },
  reviewThreadId: string,
  githubCommentIds: readonly string[]
) {
  return {
    organizationId: scope.organizationId,
    branchArtifactId: scope.branchArtifactId,
    pullRequestDetailId: scope.pullRequestDetailId,
    reviewThreadId,
    reviewId: null,
    rootCommentId: githubCommentIds[0] as string,
    path: "src/index.ts",
    line: 1,
    side: null,
    startLine: null,
    startSide: null,
    commitSha: "commit-sha",
    htmlUrl: `https://github.com/${REPOSITORY}/pull/1#discussion_${reviewThreadId}`,
    comments: githubCommentIds.map((githubCommentId, index) => ({
      githubCommentId,
      githubInReplyToCommentId: index === 0 ? null : githubCommentIds[0],
      githubHtmlUrl: `https://github.com/${REPOSITORY}/pull/1#c${githubCommentId}`,
      githubUpdatedAt: new Date("2026-09-01T00:00:00.000Z"),
      bodyMarkdown: `body ${githubCommentId}`,
      createdAt: new Date("2026-09-01T00:00:00.000Z"),
      author: { userId: scope.userId, externalAuthorId: null },
    })),
  };
}

describeIfDb("ISS-9116 comment projection batched reads", () => {
  it("checks a whole thread's external ids in one statement", async () => {
    await autoRollbackTransaction(async () => {
      const scope = await seedPullRequestScope();
      const ids = Array.from({ length: 12 }, (_, index) => `${9000 + index}`);

      const collect = startCounting();
      await withDb((tx) =>
        upsertGitHubReviewCommentThread(
          tx,
          reviewComment(scope, "review-thread-batched", ids)
        )
      );
      const issued = collect();

      expect(occurrences(issued, "comment.findMany")).toBe(
        SCOPE_CHECK_STATEMENTS_PER_UPSERT + 1
      );
      expect(occurrences(issued, "comment.findUnique")).toBe(0);
    });
  });

  it("rejects the first out-of-scope external id, as the per-id loop did", async () => {
    await autoRollbackTransaction(async () => {
      const first = await seedPullRequestScope();
      const second = await seedPullRequestScope();
      const shared = ["9100", "9101", "9102"];
      await withDb((tx) =>
        upsertGitHubReviewCommentThread(
          tx,
          reviewComment(first, "review-thread-owner", shared)
        )
      );

      await expect(
        withDb((tx) =>
          upsertGitHubReviewCommentThread(
            tx,
            reviewComment(second, "review-thread-thief", shared)
          )
        )
      ).rejects.toMatchObject({
        details: expect.objectContaining({ githubCommentId: shared[0] }),
      });
    });
  });

  it("answers the live-comment question for every affected thread at once", async () => {
    await autoRollbackTransaction(async () => {
      const scope = await seedPullRequestScope();
      const sharedRemoteId = "9200";
      const threadCount = 6;
      const threadIds: string[] = [];
      for (let index = 0; index < threadCount; index += 1) {
        const result = await withDb((tx) =>
          upsertGitHubReviewCommentThread(
            tx,
            reviewComment(scope, `review-thread-${index}`, [`${9300 + index}`])
          )
        );
        threadIds.push(result.threadId);
      }
      for (const [index, threadId] of threadIds.entries()) {
        const comment = await withDb((db) =>
          db.comment.create({
            data: {
              threadId,
              authorId: scope.userId,
              body: { type: "github_markdown", markdown: "shared" },
              bodyFormat: CommentBodyFormat.Markdown,
              plainText: "shared",
              externalId: `github:review_thread:${sharedRemoteId}:${index}`,
            },
            select: { id: true },
          })
        );
        await withDb((db) =>
          db.gitHubCommentProjection.create({
            data: {
              commentId: comment.id,
              threadId,
              githubCommentId: sharedRemoteId,
            },
          })
        );
      }

      const collect = startCounting();
      const result = await withDb((tx) =>
        softDeleteGitHubCommentRowsByRemoteId(tx, {
          organizationId: scope.organizationId,
          branchArtifactId: scope.branchArtifactId,
          pullRequestDetailId: scope.pullRequestDetailId,
          threadKind: GitHubCommentThreadKind.REVIEW_THREAD,
          githubCommentId: sharedRemoteId,
          deletedAt: new Date("2026-09-02T00:00:00.000Z"),
        })
      );
      const issued = collect();

      expect(result.commentIds).toHaveLength(threadCount);
      expect(occurrences(issued, "gitHubCommentProjection.findMany")).toBe(2);
      expect(occurrences(issued, "gitHubCommentProjection.findFirst")).toBe(0);
      expect(result.deletedThreadCount).toBe(0);
    });
  });
});
