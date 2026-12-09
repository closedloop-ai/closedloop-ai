import {
  BranchIdentityAvailability,
  branchPersonKey,
} from "@repo/api/src/types/branch-identity";
import { GitHubActorType } from "@repo/api/src/types/github-actor";
import { withDb } from "@repo/database";
import { analyzeTables } from "@repo/database/__tests__/test-helpers/planner-fixture";
import { afterEach, describe, expect, it } from "vitest";
import {
  closedloopKey,
  FIRST_PUSHED_AT,
  HAS_DATABASE,
  seedBranch,
  seedGitHubComment,
} from "@/__tests__/utils/branch-identity-sql-fixture";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { withFixtureRawClient } from "@/__tests__/utils/fixture-db";
import { resolveBranchIdentities } from "@/app/branches/branch-read-service/identity-attribution";
import { COMMENT_EVIDENCE_LIMIT } from "@/app/branches/branch-read-service/page-comment-evidence";

/**
 * ISS-10298 — Collaborator cases for GitHub comment authors, kept on
 * `resolveBranchIdentities` alone after ISS-13964 deleted the list identity
 * SQL these cases also compared against. The cross-org case is the test of the
 * author's organization predicate on both GitHub comment reads: the page read
 * in `page-comment-evidence.ts`, and the per-Branch window in
 * `comment-evidence-windows.ts` that replaces it once the page holds more than
 * `COMMENT_EVIDENCE_LIMIT` comments.
 */

const describeIfDb = HAS_DATABASE ? describe : describe.skip;
const committedOrganizations = createCommittedTestOrganizationTracker();

afterEach(() => committedOrganizations.cleanup());

async function resolveCollaborators(
  organizationId: string,
  branchId: string,
  associatedPullRequestCount: number
) {
  const projections = await withDb((db) =>
    resolveBranchIdentities(
      db,
      organizationId,
      [
        {
          branchId,
          assigneeId: null,
          firstPushedAt: FIRST_PUSHED_AT,
          associatedPullRequestCount,
        },
      ],
      []
    )
  );
  const collaborators = projections.get(branchId)?.collaborators;
  if (!collaborators) {
    throw new Error("resolveCollaborators: missing projection");
  }
  return {
    keys: collaborators.people.map(branchPersonKey),
    labels: collaborators.people.map(
      (person) => person.displayName ?? person.login ?? ""
    ),
    availability: collaborators.availability,
  };
}

describeIfDb("branch collaborator GitHub comment authors (ISS-10298)", () => {
  it("drops a Bot GitHub comment author without flagging the corpus", async () => {
    await committedOrganizations.run(async () => {
      const organizationId = await committedOrganizations.create();
      const user = await createTestUser(organizationId);
      const branchId = await seedBranch(organizationId, "github-bot", {
        firstPushedAt: FIRST_PUSHED_AT,
      });
      await seedGitHubComment({
        organizationId,
        branchId,
        label: "bot",
        author: {
          userId: user.id,
          providerUserId: "gh-bot-1",
          providerLogin: "renovate[bot]",
          displayName: "Renovate",
          providerDetail: { actorType: GitHubActorType.Bot },
        },
      });

      const js = await resolveCollaborators(organizationId, branchId, 1);

      expect(js.keys).toEqual([]);
    });
  });

  it.each([
    ["the page read", 1],
    ["a saturated page's window", COMMENT_EVIDENCE_LIMIT],
  ])(
    "keeps a cross-org GitHub comment author out of this org's collaborators through %s",
    async (_read, localCommentCount) => {
      await committedOrganizations.run(async () => {
        const organizationId = await committedOrganizations.create();
        const foreignOrganizationId = await committedOrganizations.create();
        const user = await createTestUser(organizationId);
        const foreignUser = await createTestUser(foreignOrganizationId);
        const branchId = await seedBranch(organizationId, "cross-org", {
          firstPushedAt: FIRST_PUSHED_AT,
        });
        await seedGitHubComment({
          organizationId,
          branchId,
          label: "local",
          commentCount: localCommentCount,
          author: {
            userId: user.id,
            providerUserId: "gh-local-1",
            providerLogin: "ada",
            displayName: "Ada Lovelace",
            providerDetail: { actorType: GitHubActorType.User },
          },
        });
        await seedGitHubComment({
          organizationId,
          branchId,
          label: "foreign",
          // Earliest, so the window's per-Branch cap keeps it.
          createdAt: FIRST_PUSHED_AT,
          author: {
            organizationId: foreignOrganizationId,
            userId: foreignUser.id,
            providerUserId: "gh-foreign-1",
            providerLogin: "mallory",
            displayName: "Mallory Foreign",
            providerDetail: { actorType: GitHubActorType.User },
          },
        });

        await withFixtureRawClient(
          "the ISS-10298 comment-read ANALYZE",
          (client) => analyzeTables(client, COMMENT_READ_TABLES)
        );
        const js = await resolveCollaborators(organizationId, branchId, 2);

        expect(js.labels).not.toContain("Mallory Foreign");
        expect(js.keys).not.toContain(closedloopKey(foreignUser.id));
        expect(js.keys).toEqual([closedloopKey(user.id)]);
        expect(js.labels).toEqual(["Ada Lovelace"]);

        const withoutAcquisitionGap = await resolveCollaborators(
          organizationId,
          branchId,
          0
        );
        expect(withoutAcquisitionGap.availability).toBe(
          BranchIdentityAvailability.Incomplete
        );
      });
    }
  );

  it("drops a GitHub comment author carrying no provider detail", async () => {
    await committedOrganizations.run(async () => {
      const organizationId = await committedOrganizations.create();
      const user = await createTestUser(organizationId);
      const branchId = await seedBranch(organizationId, "github-unknown", {
        firstPushedAt: FIRST_PUSHED_AT,
      });
      await seedGitHubComment({
        organizationId,
        branchId,
        label: "unknown",
        author: {
          userId: user.id,
          providerUserId: "gh-unknown-1",
          providerLogin: "mystery",
          displayName: "Mystery",
          providerDetail: null,
        },
      });

      const js = await resolveCollaborators(organizationId, branchId, 1);

      expect(js.keys).toEqual([]);
      expect(js.availability).toBe(BranchIdentityAvailability.Incomplete);
    });
  });
});

const COMMENT_READ_TABLES = [
  "comments",
  "comment_threads",
  "github_comment_projections",
  "github_comment_thread_projections",
  "external_comment_authors",
  "pull_request_detail",
] as const;
