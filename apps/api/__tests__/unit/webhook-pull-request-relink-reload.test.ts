import type { PullRequestClosedEvent } from "@octokit/webhooks-types";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  persistActivity: vi.fn(),
  reconcileLabels: vi.fn(),
  repairBranchAssociation: vi.fn(),
  withDbTx: vi.fn(),
}));

vi.mock("@/app/branches/branch-detail-signal", () => ({
  emitBranchDetailChanged: vi.fn(),
}));

vi.mock("@repo/database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const withDb = vi.fn();
  Object.assign(withDb, { tx: mocks.withDbTx });
  return { ...actual, withDb };
});

vi.mock("@repo/github/artifact-reference-parser", () => ({
  parseArtifactReferences: vi.fn().mockReturnValue([]),
}));

vi.mock("@/app/branches/branch-service", () => ({
  branchService: { upsertBranchArtifact: vi.fn() },
}));

vi.mock("@/app/branches/pull-request-author-identity", () => ({
  ensurePullRequestAuthorIdentity: vi.fn(),
}));

vi.mock(
  "@/app/webhooks/github/handlers/pull-request-label-reconciliation",
  () => ({
    reconcilePullRequestLabelsForWebhook: mocks.reconcileLabels,
  })
);

vi.mock(
  "@/app/webhooks/github/handlers/branch-activity-producer",
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    persistGitHubBranchActivity: mocks.persistActivity,
  })
);

vi.mock(
  "@/app/webhooks/github/handlers/pull-request-branch-association-repair",
  () => ({
    repairPullRequestBranchAssociationInTransaction:
      mocks.repairBranchAssociation,
  })
);

import {
  createInstallationLite,
  createPullRequest,
  createPullRequestClosedEvent,
  createRepository,
} from "@/__tests__/fixtures/github-webhook-fixtures";
import {
  createPullRequestWebhookTx,
  type PullRequestWebhookTx,
} from "@/__tests__/support/webhooks/github/pull-request-handler.test-mocks";
import { makePrDetailRow } from "@/__tests__/utils/pr-detail-helpers";
import { BranchActivityPersistStatus } from "@/app/branches/branch-activity-evidence";
import { GitHubBranchActivityProductionStatus } from "@/app/webhooks/github/handlers/branch-activity-producer";
import { handlePullRequest } from "@/app/webhooks/github/handlers/pull-request-handler";

let mockTx: PullRequestWebhookTx;

describe("handlePullRequest relink reload", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.persistActivity.mockResolvedValue({
      status: GitHubBranchActivityProductionStatus.Persisted,
      persistenceStatus: BranchActivityPersistStatus.Inserted,
    });
    mocks.reconcileLabels.mockResolvedValue(undefined);
    mocks.repairBranchAssociation.mockResolvedValue(false);

    mockTx = createPullRequestWebhookTx();
    mocks.withDbTx.mockImplementation((callback: (tx: unknown) => unknown) =>
      callback(mockTx)
    );
  });

  it("rejects when a repaired PR detail cannot be reloaded", async () => {
    setupRepo(ORG_ID);
    const prDetail = currentPrDetailRow();
    let relinked = false;
    mockTx.pullRequestDetail.findUnique.mockImplementation(() =>
      Promise.resolve(relinked ? null : prDetail)
    );
    mocks.repairBranchAssociation.mockImplementation(() => {
      relinked = true;
      return Promise.resolve(true);
    });

    await expect(
      handlePullRequest(buildClosedPullRequestEvent(), OBSERVATION)
    ).rejects.toThrow(RELOAD_FAILURE_MESSAGE);

    expect(mocks.repairBranchAssociation).toHaveBeenCalledTimes(1);
  });
});

function setupRepo(organizationId: string | null): void {
  mockTx.gitHubInstallationRepository.findFirst.mockResolvedValue({
    id: REPO_ID,
    fullName: REPO_FULL_NAME,
    installation: {
      organizationId,
      installationId: String(INSTALLATION_ID),
    },
  });
}

function currentPrDetailRow() {
  return makePrDetailRow({
    id: "current-pr-detail",
    artifactId: BRANCH_ARTIFACT_ID,
    organizationId: ORG_ID,
    number: PR_NUMBER,
    headSha: "abc123",
    linkedDoc: null,
  });
}

function buildClosedPullRequestEvent(): PullRequestClosedEvent {
  const pullRequest = createPullRequest({
    id: PR_GITHUB_ID,
    number: PR_NUMBER,
    title: "Close the relinked pull request",
    state: "closed",
    merged: false,
    closed_at: "2026-08-13T11:00:00Z",
    head: {
      sha: "abc123",
      ref: HEAD_BRANCH,
      repo: createRepository(GITHUB_REPO_ID, { default_branch: "main" }),
    },
    base: { repo: createRepository(GITHUB_REPO_ID) },
  });
  return createPullRequestClosedEvent(pullRequest, {
    repository: createRepository(GITHUB_REPO_ID),
    installation: createInstallationLite(INSTALLATION_ID),
  });
}

const ORG_ID = "org-uuid-publication";
const REPO_ID = "repo-uuid-publication";
const REPO_FULL_NAME = "acme/widgets";
const GITHUB_REPO_ID = 789;
const INSTALLATION_ID = 99;
const BRANCH_ARTIFACT_ID = "branch-artifact-publication";
const HEAD_BRANCH = "feature-branch";
const PR_NUMBER = 501;
const PR_GITHUB_ID = 9501;
const OBSERVATION = {
  deliveryId: "iss-7973-publication-delivery",
  observedAt: new Date("2026-08-13T12:00:00.000Z"),
};
const RELOAD_FAILURE_MESSAGE = /relinked pull request could not be reloaded/;
