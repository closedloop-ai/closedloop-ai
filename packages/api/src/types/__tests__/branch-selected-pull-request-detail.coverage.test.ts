import { describe, expect, it } from "vitest";
import {
  BranchDataState,
  type BranchPageDetail,
  BranchParticipationKind,
  BranchStatus,
  BranchTagAvailability,
} from "../branch";
import {
  BranchAssociatedPullRequestCompletenessState,
  BranchAssociatedPullRequestProvenance,
  BranchAssociatedPullRequestSelectionReason,
} from "../branch-associated-pull-request";
import {
  BranchViewCheckKind,
  BranchViewChecksProviderState,
} from "../branch-check-projection";
import { ChecksStatus, ReviewDecision } from "../branch-checks";
import {
  BranchMetricAvailability,
  BranchMetricPullRequestOutcome,
} from "../branch-metrics";
import {
  BranchProjectionEvidenceDelivery,
  BranchProjectionVersion,
  type CanonicalBranchProjectionV1,
} from "../branch-projection";
import {
  BranchSelectedPullRequestChecksAvailability,
  BranchSelectedPullRequestChecksSummary,
  BranchSelectedPullRequestChecksUnavailableSource,
} from "../branch-selected-pull-request-checks";
import {
  branchSelectedPullRequestDetailResponseSchema,
  mergeBranchPullRequestDetail,
  selectBranchPullRequestDetail,
} from "../branch-selected-pull-request-detail";
import { GitHubAccessDenialReason } from "../github";
import { GitHubPRState } from "../github-status";
import { ReadSource } from "../read-source";
import {
  SelectedPullRequestCheckCategory,
  SelectedPullRequestCheckSourceKind,
  SelectedPullRequestChecksCompleteness,
  SelectedPullRequestChecksHistoryMode,
  SelectedPullRequestChecksPartialReason,
} from "../selected-pull-request-checks-evidence";
import { SelectedPullRequestEvidenceUnavailableReason } from "../selected-pull-request-evidence";

const NOW = "2026-06-10T12:00:00.000Z";

function branch(over: Partial<BranchPageDetail> = {}): BranchPageDetail {
  return {
    id: "b1",
    branchName: "feature/x",
    baseBranch: null,
    repoFullName: "acme/web",
    owner: null,
    status: BranchStatus.Open,
    prNumber: null,
    prTitle: null,
    prState: null,
    prUrl: null,
    multiPrWarning: false,
    checksStatus: null,
    checksPassed: null,
    checksTotal: null,
    reviewDecision: null,
    ahead: null,
    behind: null,
    additions: null,
    deletions: null,
    filesChanged: null,
    estimatedCostUsd: null,
    lastActivityAt: NOW,
    sessionIds: ["s1"],
    prBody: null,
    prBodyHtmlUrl: null,
    headSha: null,
    mergeCommitSha: null,
    mergedAt: null,
    closedAt: null,
    openedAt: null,
    commits: [],
    sessions: [],
    mergedTrace: [],
    leadTime: { firstActivityT: null, lastActivityT: null, idleSpans: [] },
    linkedPrNumbers: [],
    linkedArtifacts: [],
    ...over,
  };
}

const completeness = {
  state: BranchAssociatedPullRequestCompletenessState.Complete,
  reasons: [],
  provenance: BranchAssociatedPullRequestProvenance.PersistedCloud,
};

function projection(
  status: BranchStatus,
  selectedId: string | null,
  additions: number | null
): CanonicalBranchProjectionV1 {
  const lazy = { delivery: BranchProjectionEvidenceDelivery.Lazy };
  return {
    version: BranchProjectionVersion.V1,
    common: {
      identity: {
        artifactId: "b1",
        projectId: null,
        projectName: null,
        branchName: "feature/x",
        repositoryFullName: "acme/web",
      },
      membership: { sessionIds: ["s1"], qualifyingSessionCount: 1 },
      people: {},
      tags: { availability: BranchTagAvailability.Available },
      pullRequests: {
        associatedCount: selectedId ? 1 : 0,
        selected: null,
        selectionReason: BranchAssociatedPullRequestSelectionReason.Active,
        completeness,
      },
      lastActiveAt: { state: BranchMetricAvailability.Complete, value: NOW },
      evidence: { comments: lazy, checks: lazy, files: lazy, trace: lazy },
      provenance: { source: ReadSource.Cloud },
    },
    list: {
      status,
      dataState: BranchDataState.Ready,
      selectedPullRequest: {
        id: selectedId,
        checksStatus: null,
        checksPassed: null,
        checksTotal: null,
      },
      changes: { additions, deletions: null, filesChanged: null },
      cost: { replicatedUsd: 1.5 },
    },
  };
}

const checksProjection = {
  headSha: "abc",
  providerState: BranchViewChecksProviderState.NoChecks,
  unavailableReason: null,
  totalCount: 0,
  truncated: false,
  items: [],
};

const OPTIONAL_SELECTED_KEYS = [
  "associatedPullRequests",
  "selectedPullRequest",
  "selectedPullRequestChecks",
  "selectedPullRequestChecksProjection",
  "pullRequestRefreshPending",
  "reviewedParticipants",
  "reviewedParticipantsTruncated",
  "canonicalMetricCycle",
] as const;

describe("selectBranchPullRequestDetail", () => {
  it("omits absent optional fields and has no canonicalSelection without a projection", () => {
    const selected = selectBranchPullRequestDetail(
      branch({ prNumber: 7, status: BranchStatus.Open })
    );
    for (const key of OPTIONAL_SELECTED_KEYS) {
      expect(selected).not.toHaveProperty(key);
    }
    expect(selected).not.toHaveProperty("canonicalSelection");
    expect(selected).not.toHaveProperty("branchName");
    expect(selected).not.toHaveProperty("canonicalProjection");
    expect(selected.prNumber).toBe(7);
    expect(selected.linkedPrNumbers).toEqual([]);
  });

  it("carries present optional fields and the canonical selection", () => {
    const canonicalProjection = projection(BranchStatus.Open, "pr-1", 3);
    const selected = selectBranchPullRequestDetail(
      branch({
        associatedPullRequests: {
          items: [],
          selectedId: null,
          selectionReason: BranchAssociatedPullRequestSelectionReason.Active,
          completeness,
        },
        selectedPullRequest: null,
        selectedPullRequestChecks: {
          status: BranchSelectedPullRequestChecksAvailability.Unavailable,
          source: BranchSelectedPullRequestChecksUnavailableSource.Access,
          reason: GitHubAccessDenialReason.NotConnected,
        },
        selectedPullRequestChecksProjection: checksProjection,
        pullRequestRefreshPending: true,
        reviewedParticipants: [],
        reviewedParticipantsTruncated: false,
        canonicalMetricCycle: null,
        canonicalProjection,
      })
    );
    expect(selected.selectedPullRequest).toBeNull();
    expect(selected.pullRequestRefreshPending).toBe(true);
    expect(selected.selectedPullRequestChecksProjection).toBe(checksProjection);
    expect(selected.reviewedParticipantsTruncated).toBe(false);
    expect(selected.canonicalMetricCycle).toBeNull();
    expect(selected.reviewedParticipants).toEqual([]);
    expect(selected.associatedPullRequests?.selectedId).toBeNull();
    expect(selected.selectedPullRequestChecks?.status).toBe(
      BranchSelectedPullRequestChecksAvailability.Unavailable
    );
    expect(selected.canonicalSelection).toEqual({
      pullRequests: canonicalProjection.common.pullRequests,
      status: BranchStatus.Open,
      selectedPullRequest: canonicalProjection.list.selectedPullRequest,
      changes: canonicalProjection.list.changes,
    });
  });
});

describe("mergeBranchPullRequestDetail", () => {
  it("replaces selected fields, clears stale optional ones, keeps shared ones", () => {
    const previous = branch({
      branchName: "keep/me",
      prNumber: 1,
      pullRequestRefreshPending: true,
      reviewedParticipantsTruncated: true,
    });
    const merged = mergeBranchPullRequestDetail(previous, {
      ...selectBranchPullRequestDetail(branch({ prNumber: 2 })),
    });
    expect(merged.branchName).toBe("keep/me");
    expect(merged.prNumber).toBe(2);
    expect(merged).not.toHaveProperty("pullRequestRefreshPending");
    expect(merged).not.toHaveProperty("reviewedParticipantsTruncated");
    expect(merged).not.toHaveProperty("canonicalSelection");
  });

  it("drops the projection when the branch has one but the selection has none", () => {
    const merged = mergeBranchPullRequestDetail(
      branch({ canonicalProjection: projection(BranchStatus.Open, null, 1) }),
      selectBranchPullRequestDetail(branch())
    );
    expect(merged).not.toHaveProperty("canonicalProjection");
  });

  it("ignores a canonical selection when the branch has no projection", () => {
    const selection = selectBranchPullRequestDetail(
      branch({ canonicalProjection: projection(BranchStatus.Merged, "x", 9) })
    );
    const merged = mergeBranchPullRequestDetail(branch(), selection);
    expect(merged).not.toHaveProperty("canonicalProjection");
  });

  it("rewrites only the selection slices of an existing projection", () => {
    const base = projection(BranchStatus.Open, null, 1);
    const next = projection(BranchStatus.Merged, "pr-2", 42);
    const merged = mergeBranchPullRequestDetail(
      branch({ canonicalProjection: base }),
      selectBranchPullRequestDetail(branch({ canonicalProjection: next }))
    );
    const result = merged.canonicalProjection;
    expect(result?.list.status).toBe(BranchStatus.Merged);
    expect(result?.list.selectedPullRequest.id).toBe("pr-2");
    expect(result?.list.changes.additions).toBe(42);
    expect(result?.common.pullRequests.associatedCount).toBe(1);
    expect(result?.list.cost).toBe(base.list.cost);
    expect(result?.common.identity).toBe(base.common.identity);
  });
});

function minimalResponse(): Record<string, unknown> {
  const { canonicalSelection: _drop, ...rest } = selectBranchPullRequestDetail(
    branch()
  );
  return rest;
}

function issuePaths(input: unknown): string[] {
  const parsed = branchSelectedPullRequestDetailResponseSchema.safeParse(input);
  return parsed.success
    ? []
    : parsed.error.issues.map((issue) => issue.path.join("."));
}

describe("branchSelectedPullRequestDetailResponseSchema", () => {
  it("accepts the minimal selected payload", () => {
    expect(issuePaths(minimalResponse())).toEqual([]);
  });

  it("rejects a non-positive prNumber and a fractional count", () => {
    expect(issuePaths({ ...minimalResponse(), prNumber: 0 })).toEqual([
      "prNumber",
    ]);
    expect(issuePaths({ ...minimalResponse(), additions: 1.5 })).toEqual([
      "additions",
    ]);
  });

  it("rejects an offset-less timestamp and pullRequestRefreshPending false", () => {
    expect(
      issuePaths({ ...minimalResponse(), mergedAt: "2026-06-10 12:00" })
    ).toEqual(["mergedAt"]);
    expect(
      issuePaths({ ...minimalResponse(), pullRequestRefreshPending: false })
    ).toEqual(["pullRequestRefreshPending"]);
  });

  it("accepts each selected-checks union arm and rejects a mismatched reason", () => {
    const checks = (selectedPullRequestChecks: unknown) =>
      issuePaths({ ...minimalResponse(), selectedPullRequestChecks });
    const access = {
      status: BranchSelectedPullRequestChecksAvailability.Unavailable,
      source: BranchSelectedPullRequestChecksUnavailableSource.Access,
      reason: GitHubAccessDenialReason.NotConnected,
      retryAfterSeconds: null,
    };
    const evidence = {
      ...access,
      source: BranchSelectedPullRequestChecksUnavailableSource.Evidence,
      reason: SelectedPullRequestEvidenceUnavailableReason.MalformedRequest,
    };
    expect(checks(access)).toEqual([]);
    expect(checks(evidence)).toEqual([]);
    expect(checks({ ...access, reason: evidence.reason })).toEqual([
      "selectedPullRequestChecks",
    ]);
    expect(checks({ ...evidence, retryAfterSeconds: -1 })).toEqual([
      "selectedPullRequestChecks.retryAfterSeconds",
    ]);
  });

  it("accepts only reviewed participants with a review-state decision", () => {
    const [participant] = fullPayload.reviewedParticipants;
    const states = (state: string) =>
      issuePaths({
        ...minimalResponse(),
        reviewedParticipants: [{ ...participant, state }],
      });
    expect(states(ReviewDecision.Approved)).toEqual([]);
    expect(states(ReviewDecision.Commented)).toEqual([]);
    expect(states(ReviewDecision.Dismissed)).toEqual([
      "reviewedParticipants.0.state",
    ]);
  });
});

const OFFSET_TIME = "2026-06-10T12:00:00+02:00";
const PR = {
  id: "pr-1",
  repositoryFullName: "acme/web",
  number: 4,
  title: "t",
  url: "u",
  state: GitHubPRState.Merged,
  isDraft: false,
  reviewDecision: ReviewDecision.Approved,
  openedAt: OFFSET_TIME,
  closedAt: NOW,
  mergedAt: NOW,
  lifecycleObserved: true,
};
const app = { nodeId: "n", databaseId: 1, slug: "s", name: "a", url: "u" };
const check = {
  ...{ providerId: "p", sourceIdentity: "si", name: "build" },
  sourceKind: SelectedPullRequestCheckSourceKind.CheckRun,
  sourceApp: app,
  ...{ providerStatus: "COMPLETED", providerConclusion: "SUCCESS" },
  category: SelectedPullRequestCheckCategory.Failing,
  ...{ createdAt: NOW, startedAt: NOW, completedAt: NOW, targetUrl: "u" },
};
const checksValue = {
  identity: {
    githubId: "g",
    repositoryFullName: "acme/web",
    number: 4,
    url: "u",
  },
  revision: { headSha: "abc" },
  checks: [check],
  counts: {
    ...{ providerExpected: 1, providerReturned: 1, normalizedAttempts: 1 },
    ...{
      emitted: 1,
      total: 1,
      successful: 0,
      failing: 1,
      pending: 0,
      neutral: 0,
    },
  },
  pagination: {
    pageSize: 1,
    pagesFetched: 1,
    acquisitionMaximum: 2,
    reachedAcquisitionMaximum: false,
  },
  history: {
    mode: SelectedPullRequestChecksHistoryMode.LatestPerSourceFromProviderRollup,
    ...{ providerLimit: null, rawAttempts: 1, emittedSources: 1 },
  },
  coverage: {
    completeness: SelectedPullRequestChecksCompleteness.Partial,
    reasons: [SelectedPullRequestChecksPartialReason.AcquisitionCapped],
    interruption: {
      reason: SelectedPullRequestEvidenceUnavailableReason.MalformedRequest,
      retryAfterSeconds: 3,
    },
  },
  summary: BranchSelectedPullRequestChecksSummary.Failing,
};
const fullPayload = {
  ...minimalResponse(),
  associatedPullRequests: {
    items: [PR],
    selectedId: "pr-1",
    selectionReason: BranchAssociatedPullRequestSelectionReason.Active,
    completeness,
  },
  selectedPullRequest: {
    ...PR,
    ...{ body: "b", headRefOid: "h", mergeCommitSha: "m", changedFiles: 1 },
    ...{ additions: 2, deletions: 3, baseRefName: "main", authorLogin: "o" },
  },
  selectedPullRequestChecks: {
    status: BranchSelectedPullRequestChecksAvailability.Available,
    value: checksValue,
  },
  selectedPullRequestChecksProjection: {
    ...checksProjection,
    totalCount: 1,
    items: [
      {
        ...{ id: "c", kind: BranchViewCheckKind.CheckRun, name: "build" },
        ...{ status: "COMPLETED", conclusion: "SUCCESS", targetUrl: "u" },
      },
    ],
  },
  reviewedParticipants: [
    {
      ...{
        login: "octo",
        avatarUrl: "a",
        participation: BranchParticipationKind.Reviewed,
      },
      state: ReviewDecision.ChangesRequested,
      ...{
        submittedAt: OFFSET_TIME,
        providerReviewId: "r",
        providerUrl: "u",
        prNumber: 4,
      },
    },
  ],
  canonicalMetricCycle: {
    ...{ cycleId: "c1", openedAt: NOW, terminalAt: NOW },
    outcome: BranchMetricPullRequestOutcome.Merged,
    successfulPushes: [{ cycleId: "c1", occurredAt: NOW }],
  },
  canonicalSelection: {
    pullRequests: {
      associatedCount: 1,
      selected: PR,
      selectionReason: BranchAssociatedPullRequestSelectionReason.Active,
      completeness,
    },
    status: BranchStatus.Merged,
    selectedPullRequest: {
      id: "pr-1",
      checksStatus: ChecksStatus.Passing,
      checksPassed: 1,
      checksTotal: 1,
    },
    changes: { additions: 1, deletions: 2, filesChanged: 3 },
  },
};

describe("branchSelectedPullRequestDetailResponseSchema round trip", () => {
  it("keeps every nested field of a fully populated payload", () => {
    const parsed =
      branchSelectedPullRequestDetailResponseSchema.safeParse(fullPayload);
    expect(parsed.error?.issues).toBeUndefined();
    expect(parsed.data).toEqual(fullPayload);
  });

  it("rejects a negative canonical change count at its path", () => {
    expect(
      issuePaths({
        ...fullPayload,
        canonicalSelection: {
          ...fullPayload.canonicalSelection,
          changes: { additions: -1, deletions: null, filesChanged: null },
        },
      })
    ).toEqual(["canonicalSelection.changes.additions"]);
  });
});
