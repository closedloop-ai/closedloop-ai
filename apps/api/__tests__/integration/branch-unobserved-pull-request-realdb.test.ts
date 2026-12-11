import { BranchStatus } from "@repo/api/src/types/branch";
import { GitHubPRState } from "@repo/api/src/types/github";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import { branchReadService } from "@/app/branches/branch-read-service";
import {
  hiddenState,
  initialObservedAt,
  newestObservedAt,
  pointBranchAtPullRequest,
  providerRepositoryId,
  readVisibility,
  repositoryFullName,
  seedBranches,
  seedFactlessCurrentPullRequest,
  seedHistoricalMergedPullRequest,
  seedOrganization,
  setArtifactStatus,
  setAvailableAuthority,
  setPullRequestAuthorityGroup,
  setPullRequestHeadRepository,
  visibleState,
} from "../support/branches/cloud-eligibility-realdb.test-helpers";
import { createCommittedTestOrganizationTracker } from "../utils/db-helpers";

const hasDatabase = Boolean(keys().DATABASE_URL);
const committedOrganizations = createCommittedTestOrganizationTracker();

afterEach(async () => {
  await committedOrganizations.cleanup();
});

describe.skipIf(!hasDatabase)(
  "ISS-8422 unobserved pull requests (real Postgres)",
  () => {
    it("admits a branch whose current pull request observed nothing", async () => {
      const organization = await seedOrganization(
        committedOrganizations,
        "unobserved-pr"
      );
      const branchName = "feature/unobserved-pr";
      const branchId =
        (await seedBranches(organization, [branchName])).get(branchName) ?? "";
      await setAvailableAuthority(
        organization.repositoryId,
        "main",
        newestObservedAt
      );
      await expect(
        readVisibility(organization.organizationId, branchId)
      ).resolves.toEqual(visibleState(branchId));

      const factlessPullRequestId = await seedFactlessCurrentPullRequest(
        organization,
        branchId,
        "unobserved"
      );
      await expect(
        readVisibility(organization.organizationId, branchId)
      ).resolves.toEqual(visibleState(branchId));

      await setPullRequestAuthorityGroup(factlessPullRequestId, {
        repositoryFullName: "different-owner/cloud-eligibility",
        providerRepositoryId,
        observedAt: initialObservedAt,
      });
      await expect(
        readVisibility(organization.organizationId, branchId)
      ).resolves.toEqual(hiddenState);

      await setPullRequestAuthorityGroup(factlessPullRequestId, {
        repositoryFullName,
        providerRepositoryId,
        observedAt: initialObservedAt,
      });
      await expect(
        readVisibility(organization.organizationId, branchId)
      ).resolves.toEqual(visibleState(branchId));
    }, 25_000);

    it("agrees with the status filter when two unwitnessed open PRs are ambiguous", async () => {
      const organization = await seedOrganization(
        committedOrganizations,
        "ambiguous-unobserved"
      );
      const branchName = "feature/ambiguous-unobserved";
      const branchId =
        (await seedBranches(organization, [branchName])).get(branchName) ?? "";
      await setAvailableAuthority(
        organization.repositoryId,
        "main",
        newestObservedAt
      );
      await seedHistoricalMergedPullRequest(organization, branchId);
      await seedFactlessCurrentPullRequest(
        organization,
        branchId,
        "amb-one",
        8422
      );
      await seedFactlessCurrentPullRequest(
        organization,
        branchId,
        "amb-two",
        8423
      );

      await drainUntilQuiescent();
      const detail = await branchReadService.getBranchDetail(
        organization.organizationId,
        branchId
      );
      expect(detail?.prState).toBeNull();
      expect(detail?.associatedPullRequests?.selectedId).toBeNull();
      expect(detail?.status).toBe(BranchStatus.Draft);

      const merged = await branchReadService.listBranches(
        organization.organizationId,
        { limit: 10, offset: 0, status: [BranchStatus.Merged] }
      );
      expect(merged.items.map(({ id }) => id)).not.toContain(branchId);

      const draft = await branchReadService.listBranches(
        organization.organizationId,
        { limit: 10, offset: 0, status: [BranchStatus.Draft] }
      );
      expect(draft.items.map(({ id }) => id)).toContain(branchId);
    }, 25_000);

    it("keeps a merged artifact's row and its status filters in step when its only PR is factless", async () => {
      const organization = await seedOrganization(
        committedOrganizations,
        "merged-unobserved"
      );
      const branchName = "feature/merged-unobserved";
      const branchId =
        (await seedBranches(organization, [branchName])).get(branchName) ?? "";
      await setAvailableAuthority(
        organization.repositoryId,
        "main",
        newestObservedAt
      );
      await setArtifactStatus(branchId, GitHubPRState.Merged);
      await seedFactlessCurrentPullRequest(
        organization,
        branchId,
        "merged-unobserved"
      );

      await drainUntilQuiescent();
      const detail = await branchReadService.getBranchDetail(
        organization.organizationId,
        branchId
      );
      expect(detail?.prState).toBeNull();
      expect(detail?.status).toBe(BranchStatus.Merged);

      const merged = await branchReadService.listBranches(
        organization.organizationId,
        { limit: 10, offset: 0, status: [BranchStatus.Merged] }
      );
      expect(merged.items.map(({ id }) => id)).toContain(branchId);

      const open = await branchReadService.listBranches(
        organization.organizationId,
        { limit: 10, offset: 0, status: [BranchStatus.Open] }
      );
      expect(open.items.map(({ id }) => id)).not.toContain(branchId);

      const draft = await branchReadService.listBranches(
        organization.organizationId,
        { limit: 10, offset: 0, status: [BranchStatus.Draft] }
      );
      expect(draft.items.map(({ id }) => id)).not.toContain(branchId);
    }, 25_000);

    it("still ranks a terminal PR when one unwitnessed PR was written twice", async () => {
      const organization = await seedOrganization(
        committedOrganizations,
        "duplicate-unobserved"
      );
      const branchName = "feature/duplicate-unobserved";
      const branchId =
        (await seedBranches(organization, [branchName])).get(branchName) ?? "";
      await setAvailableAuthority(
        organization.repositoryId,
        "main",
        newestObservedAt
      );
      await seedHistoricalMergedPullRequest(organization, branchId);
      await seedFactlessCurrentPullRequest(
        organization,
        branchId,
        "dup-with-repo-id",
        8422
      );
      await seedFactlessCurrentPullRequest(
        organization,
        branchId,
        "dup-without-repo-id",
        8422,
        { withRepositoryId: false }
      );

      await drainUntilQuiescent();
      const detail = await branchReadService.getBranchDetail(
        organization.organizationId,
        branchId
      );
      expect(detail?.prState).toBe(GitHubPRState.Merged);

      const merged = await branchReadService.listBranches(
        organization.organizationId,
        { limit: 10, offset: 0, status: [BranchStatus.Merged] }
      );
      expect(merged.items.map(({ id }) => id)).toContain(branchId);
    }, 25_000);

    it("refuses a current pull request whose head repository contradicts the branch", async () => {
      const organization = await seedOrganization(
        committedOrganizations,
        "foreign-head"
      );
      const branchName = "feature/foreign-head";
      const branchId =
        (await seedBranches(organization, [branchName])).get(branchName) ?? "";
      await setAvailableAuthority(
        organization.repositoryId,
        "main",
        newestObservedAt
      );
      const pullRequestId = await seedFactlessCurrentPullRequest(
        organization,
        branchId,
        "foreign-head"
      );
      await expect(
        readVisibility(organization.organizationId, branchId)
      ).resolves.toEqual(visibleState(branchId));

      await setPullRequestHeadRepository(
        pullRequestId,
        "different-owner/cloud-eligibility"
      );
      await expect(
        readVisibility(organization.organizationId, branchId)
      ).resolves.toEqual(hiddenState);

      await setPullRequestHeadRepository(pullRequestId, repositoryFullName);
      await expect(
        readVisibility(organization.organizationId, branchId)
      ).resolves.toEqual(visibleState(branchId));
    }, 25_000);

    it("refuses a current pointer at a factless row owned by another branch", async () => {
      const organization = await seedOrganization(
        committedOrganizations,
        "foreign-pointer"
      );
      const branchName = "feature/foreign-pointer";
      const otherBranchName = "feature/foreign-pointer-owner";
      const branchIds = await seedBranches(organization, [
        branchName,
        otherBranchName,
      ]);
      const branchId = branchIds.get(branchName) ?? "";
      const otherBranchId = branchIds.get(otherBranchName) ?? "";
      await setAvailableAuthority(
        organization.repositoryId,
        "main",
        newestObservedAt
      );

      const foreignPullRequestId = await seedFactlessCurrentPullRequest(
        organization,
        otherBranchId,
        "foreign"
      );
      await pointBranchAtPullRequest(branchId, foreignPullRequestId);

      await expect(
        readVisibility(organization.organizationId, branchId)
      ).resolves.toEqual({
        ids: [otherBranchId],
        total: 1,
        detailId: null,
      });
    }, 25_000);
  }
);
