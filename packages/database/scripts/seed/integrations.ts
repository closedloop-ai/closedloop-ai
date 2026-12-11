import { GitHubPRState, ReviewDecision } from "../../generated/client";
import type { TransactionClient } from "../../generated/internal/prismaNamespace";
import type { CoreSeedResult } from "./core";
import {
  createUpsertCounts,
  deterministicUuid,
  logUpsertSummary,
  seedLog,
  upsertRow,
} from "./helpers";
import type { SeedContext } from "./index";
import { resolveSeedRunPlan, type SeedRunPlan } from "./profiles";

/**
 * Seeds GitHub integration entities:
 * - GitHubInstallation (reuses the one created by seedCoreEntities)
 * - GitHubInstallationRepository (reuses the one created by seedCoreEntities)
 * - GitHubUserConnection
 * - PullRequestDetail (linked to the seeded BRANCH artifact)
 * - GitHubPRReview (inline review comments now live in the unified
 *   CommentThread/Comment projections, seeded in customization.ts)
 *
 * All external IDs use syntactically valid numeric-string placeholders that
 * look like real GitHub API responses (8-digit integers).
 *
 * All operations are idempotent — re-running the seed updates in place.
 *
 * @param prisma - Initialized PrismaClient connected to the target database.
 * @param context - Resolved organization and user identifiers.
 * @param coreResult - IDs for seeded core entities (artifacts, projects, etc.).
 */
export async function seedIntegrationEntities(
  prisma: TransactionClient,
  context: SeedContext,
  coreResult: CoreSeedResult,
  _plan: SeedRunPlan = resolveSeedRunPlan()
): Promise<void> {
  const { organizationId, userId } = context;
  const { githubRepositoryId, branchArtifactId } = coreResult;
  const counts = createUpsertCounts();

  seedLog("Seeding integration entities (GitHub)…");

  const githubUserPlaceholder = `seed-gh-user-${organizationId}`;
  const githubPrPlaceholder = `seed-gh-pr-${organizationId}-1`;
  const githubReviewPlaceholder = `seed-gh-review-${organizationId}-1`;

  const userConnectionId = deterministicUuid(
    `github-user-connection:${organizationId}:${userId}`
  );

  await upsertRow({
    model: "GitHubUserConnection",
    id: userConnectionId,
    upsert: () =>
      prisma.gitHubUserConnection.upsert({
        where: {
          organizationId_userId: {
            organizationId,
            userId,
          },
        },
        create: {
          id: userConnectionId,
          organizationId,
          userId,
          githubUserId: githubUserPlaceholder,
          githubNodeId: `U_kgDO_seed_${organizationId}`,
          login: "seed-user",
          normalizedLogin: "seed-user",
          avatarUrl: "https://avatars.githubusercontent.com/u/55443322",
          profileUrl: "https://github.com/seed-user",
          scopes: ["repo", "read:org"],
        },
        update: {
          login: "seed-user",
          normalizedLogin: "seed-user",
        },
        select: { id: true },
      }),
    counts,
  });

  const pullRequestDetailId = deterministicUuid(
    `pull-request-detail:${organizationId}:seed-pr-1`
  );

  await upsertRow({
    model: "PullRequestDetail",
    id: pullRequestDetailId,
    upsert: () =>
      prisma.pullRequestDetail.upsert({
        where: { id: pullRequestDetailId },
        create: {
          id: pullRequestDetailId,
          branchArtifactId,
          organizationId,
          repositoryId: githubRepositoryId,
          githubId: githubPrPlaceholder,
          number: 1,
          title: "Seed pull request: add feature branch",
          htmlUrl: "https://github.com/seed-org/seed-repo/pull/1",
          body: "This is a seed pull request created for development and testing purposes.",
          prState: GitHubPRState.OPEN,
          isDraft: false,
          isCurrent: true,
        },
        update: {
          title: "Seed pull request: add feature branch",
          isCurrent: true,
        },
        select: { id: true },
      }),
    counts,
  });

  const prReviewId = deterministicUuid(
    `github-pr-review:${organizationId}:seed-review-1`
  );

  await upsertRow({
    model: "GitHubPRReview",
    id: prReviewId,
    upsert: () =>
      prisma.gitHubPRReview.upsert({
        where: { id: prReviewId },
        create: {
          id: prReviewId,
          pullRequestId: pullRequestDetailId,
          githubReviewId: githubReviewPlaceholder,
          authorLogin: "seed-reviewer",
          state: ReviewDecision.APPROVED,
          body: "Looks good! Seed review comment.",
          htmlUrl:
            "https://github.com/seed-org/seed-repo/pull/1#pullrequestreview-33221100",
          submittedAt: new Date("2024-01-15T10:00:00Z"),
        },
        update: {
          state: ReviewDecision.APPROVED,
        },
        select: { id: true },
      }),
    counts,
  });

  logUpsertSummary(counts);

  await seedSlackEntities(prisma, context);
}

/**
 * Seeds Slack integration entities:
 * - SlackIntegration (one per org, placeholder accessToken / botUserId / teamId / teamName)
 *
 * All external IDs use placeholder strings that are syntactically valid but not
 * tied to a real Slack workspace.
 *
 * All operations are idempotent — re-running the seed updates in place.
 *
 * @param prisma - Initialized PrismaClient connected to the target database.
 * @param context - Resolved organization and user identifiers.
 */
async function seedSlackEntities(
  prisma: TransactionClient,
  context: SeedContext
): Promise<void> {
  const { organizationId } = context;
  const counts = createUpsertCounts();

  seedLog("Seeding Slack integration entities…");

  const slackIntegrationId = deterministicUuid(
    `slack-integration:${organizationId}:seed`
  );

  await upsertRow({
    model: "SlackIntegration",
    id: slackIntegrationId,
    upsert: () =>
      prisma.slackIntegration.upsert({
        where: { organizationId },
        create: {
          id: slackIntegrationId,
          organizationId,
          accessToken: "xoxb-seed-placeholder-token",
          botUserId: "U_SEED_BOT",
          teamId: "T_SEED_TEAM",
          teamName: "Seed Workspace",
        },
        update: {
          teamName: "Seed Workspace",
        },
        select: { id: true },
      }),
    counts,
  });

  logUpsertSummary(counts);
}
