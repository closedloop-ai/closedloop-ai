import { BranchStatus } from "@repo/api/src/types/branch";
import { GitHubPRState } from "@repo/api/src/types/github";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  pullRequest,
  REPO,
} from "@/__tests__/support/branches/canonical-projection.test-fixtures";
import {
  BRANCH_LIST_STORED_STATUS_INVALID_EVENT,
  branchListStoredStatusInvalidThrottle,
} from "./stored-list-status-telemetry";
import {
  type BranchStoredListValues,
  storedListRowValues,
} from "./stored-list-values";

const { logError } = vi.hoisted(() => ({ logError: vi.fn() }));
vi.mock("@repo/observability/log", () => ({
  log: { error: logError, warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const ORGANIZATION_ID = "00000000-0000-4000-8000-000000000010";
const BRANCH_ID = "00000000-0000-4000-8000-000000000001";
const SELECTED_ID = "00000000-0000-4000-8000-000000000002";
const OTHER_ID = "00000000-0000-4000-8000-000000000003";
const STORED_AT = new Date("2026-08-19T08:00:00.000Z");

describe("storedListRowValues", () => {
  beforeEach(() => {
    branchListStoredStatusInvalidThrottle.clear();
  });

  it("renders every stored value and reads the selected pull request through the pointer", () => {
    const liveStatus = vi.fn(() => BranchStatus.Open);

    const values = storedListRowValues(
      row(stored({ listStatus: BranchStatus.Merged })),
      [
        { id: `${REPO}#7`, number: 7, repositoryFullName: REPO },
        { id: "acme/other#8", number: 8, repositoryFullName: "acme/other" },
        { id: `${REPO}#8`, number: 8, repositoryFullName: REPO },
      ],
      liveStatus
    );

    expect(liveStatus).not.toHaveBeenCalled();
    expect(values).toEqual({
      status: BranchStatus.Merged,
      selectedPullRequest: expect.objectContaining({ id: SELECTED_ID }),
      selectedPullRequestState: GitHubPRState.Merged,
      selectedItemId: `${REPO}#8`,
      associatedCount: 2,
      additions: 40,
      deletions: 2,
      filesChanged: 3,
      analyticsAdditions: 39,
      analyticsDeletions: 1,
      lastActiveAt: expect.objectContaining({ value: STORED_AT.toISOString() }),
      qualifyingSessionCount: 5,
    });
  });

  it("reports no state for a selected pull request nobody observed", () => {
    const values = storedListRowValues(
      row(stored({ listPullRequestObserved: false })),
      [],
      () => BranchStatus.Open
    );

    expect(values.selectedPullRequest?.id).toBe(SELECTED_ID);
    expect(values.selectedPullRequestState).toBeNull();
    expect(values.selectedItemId).toBeNull();
  });

  it("renders the live status for a NULL or unrecognised stored status", () => {
    for (const listStatus of [null, "not-a-status"]) {
      const liveStatus = vi.fn(() => BranchStatus.Draft);

      const values = storedListRowValues(
        row(stored({ listStatus })),
        [],
        liveStatus
      );

      expect(values.status, String(listStatus)).toBe(BranchStatus.Draft);
      expect(liveStatus).toHaveBeenCalledTimes(1);
    }
  });

  it("reports a stored status that is not a member, and nothing for NULL or a member", () => {
    for (const listStatus of [null, BranchStatus.Merged]) {
      storedListRowValues(
        row(stored({ listStatus })),
        [],
        () => BranchStatus.Open
      );
    }
    expect(logError).not.toHaveBeenCalled();

    storedListRowValues(
      row(stored({ listStatus: "not-a-status" })),
      [],
      () => BranchStatus.Open
    );

    expect(logError).toHaveBeenCalledOnce();
    expect(logError).toHaveBeenCalledWith(
      BRANCH_LIST_STORED_STATUS_INVALID_EVENT,
      expect.objectContaining({
        organizationId: ORGANIZATION_ID,
        branchId: BRANCH_ID,
        listStatus: "not-a-status",
      })
    );
  });

  it("reads no Last active and no pull request when none is stored", () => {
    const values = storedListRowValues(
      row(stored({ lastActivityAt: null, listPullRequestDetailId: null })),
      [],
      () => BranchStatus.Open
    );

    expect(values.lastActiveAt.value).toBeNull();
    expect(values.selectedPullRequest).toBeNull();
  });
});

function stored(
  overrides: Partial<BranchStoredListValues>
): BranchStoredListValues {
  return {
    listStatus: BranchStatus.Open,
    listPullRequestDetailId: SELECTED_ID,
    associatedPullRequestCount: 2,
    listPullRequestObserved: true,
    locAdditions: 40,
    locDeletions: 2,
    locFilesChanged: 3,
    locCacheAdditions: 39,
    locCacheDeletions: 1,
    sessionCount: 5,
    lastActivityAt: STORED_AT,
    ...overrides,
  };
}

function row(branch: BranchStoredListValues) {
  return {
    id: BRANCH_ID,
    organizationId: ORGANIZATION_ID,
    branch: { ...branch, repositoryFullName: REPO, repository: null },
    pullRequestDetails: [
      pullRequest({ id: OTHER_ID, number: 7, prState: GitHubPRState.Merged }),
      pullRequest({
        id: SELECTED_ID,
        number: 8,
        prState: GitHubPRState.Merged,
      }),
    ],
  };
}
