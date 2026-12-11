// gardener-support: test and story data, not shipped
import {
  type BranchPageDetail,
  BranchProvenance,
  type BranchSelectedPullRequestDetail,
  BranchStatus,
  classifyBranchProvenance,
} from "@repo/api/src/types/branch";
import {
  type BranchAssociatedPullRequest,
  BranchAssociatedPullRequestCompletenessState,
  BranchAssociatedPullRequestProvenance,
  BranchAssociatedPullRequestSelectionReason,
} from "@repo/api/src/types/branch-associated-pull-request";
import {
  BranchViewCheckKind,
  BranchViewChecksProviderState,
} from "@repo/api/src/types/branch-check-projection";
import {
  ChecksStatus,
  ReviewDecision,
} from "@repo/api/src/types/branch-checks";
import {
  BranchPhaseAttributionCompleteness,
  type BranchPhaseAttributionResult,
} from "@repo/api/src/types/branch-phase-attribution";
import { GitHubPRState } from "@repo/api/src/types/github-status";
import {
  type BranchDetailsTabInput,
  detailsAssociatedRecord,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-fixtures";
import {
  DetailsLinkEnd,
  DetailsLinkType,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-model";
import {
  ArtifactKind,
  ArtifactStatus,
  type GenericArtifact,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import {
  formatCostPrecise,
  formatLocPerDollar,
} from "@repo/app/shared/lib/format-utils";
import {
  branchMetricCycleFromPullRequest,
  calculateBranchDetailMetrics,
} from "@repo/lib/branches/branch-detail-outcomes";
import type { BranchMetricLocContribution } from "@repo/lib/branches/branch-publication-loc";
import { createElement } from "react";
import { deriveLifecycleBadge } from "../../lib/merge-status-derivation";
import {
  completePhaseAttribution,
  completeSelectedPullRequest,
  completeSelectedPullRequestChecks,
  populatedDetail,
} from "../branch-story-metric-fixtures";
import {
  LifecycleBadgeChip,
  ReviewDecisionLabel,
} from "../detail/branch-pr-status-panel";

const MERGED_PR_ID = "owner/repo#1270";
const OPEN_PR_ID = "owner/repo#1284";
const HOUR_MS = 60 * 60 * 1000;
const OPEN_PR_SHIFT_MS = 23 * HOUR_MS;
const OPEN_PR_COST_SCALE = 0.5;

export const BRANCH_DESIGN_PULL_REQUEST_IDS = {
  Merged: MERGED_PR_ID,
  Open: OPEN_PR_ID,
} as const;

const mergedBase = populatedDetail();
const mergedPullRequest: BranchSelectedPullRequestDetail = {
  ...completeSelectedPullRequest(),
  title: "Fixture: add the Branch Detail page",
  body: "Fixture: implements the Branch Detail shell.",
};

const [mergedSession] = mergedBase.sessions;
const BRANCH_SESSIONS: BranchPageDetail["sessions"] = mergedSession
  ? [
      {
        ...mergedSession,
        name: "Fixture: scaffold the shell",
        ownerUserName: "Morgan Fixture",
      },
      {
        ...mergedSession,
        sessionId: "s2",
        slug: "sess-two",
        name: "Fixture: split the empty states",
        startedAt: "2026-06-18T10:00:00.000Z",
        endedAt: "2026-06-18T11:00:00.000Z",
        isPrimary: false,
        estimatedCostUsd: (mergedSession.estimatedCostUsd ?? 0) * 0.5,
        ownerUserName: "Alice Fixture",
      },
    ]
  : [];
const BRANCH_SESSION_COST_USD = BRANCH_SESSIONS.reduce(
  (sum, session) => sum + (session.estimatedCostUsd ?? 0),
  0
);
const branchLevel = {
  sessions: BRANCH_SESSIONS,
  sessionIds: BRANCH_SESSIONS.map((session) => session.sessionId),
  estimatedCostUsd: BRANCH_SESSION_COST_USD,
  linkedPrNumbers: [1270, 1284],
};

const openPullRequest: BranchSelectedPullRequestDetail = {
  ...mergedPullRequest,
  id: OPEN_PR_ID,
  number: 1284,
  title: "Fixture: tighten Branch detail empty states",
  url: "https://github.com/owner/repo/pull/1284",
  state: GitHubPRState.Open,
  reviewDecision: ReviewDecision.ChangesRequested,
  openedAt: "2026-06-18T09:00:00.000Z",
  closedAt: null,
  mergedAt: null,
  body: "Fixture: splits the awaiting-sync and not-present states.",
  headRefOid: "d".repeat(40),
  mergeCommitSha: null,
  changedFiles: 2,
  additions: 64,
  deletions: 12,
};

function associatedItem(
  pullRequest: BranchSelectedPullRequestDetail
): BranchAssociatedPullRequest {
  return {
    id: pullRequest.id,
    repositoryFullName: pullRequest.repositoryFullName,
    number: pullRequest.number,
    title: pullRequest.title,
    url: pullRequest.url,
    state: pullRequest.state,
    isDraft: pullRequest.isDraft,
    reviewDecision: pullRequest.reviewDecision,
    openedAt: pullRequest.openedAt,
    closedAt: pullRequest.closedAt,
    mergedAt: pullRequest.mergedAt,
  };
}

function collectionSelecting(selectedId: string) {
  return {
    items: [associatedItem(openPullRequest), associatedItem(mergedPullRequest)],
    selectedId,
    selectionReason:
      selectedId === OPEN_PR_ID
        ? BranchAssociatedPullRequestSelectionReason.Active
        : BranchAssociatedPullRequestSelectionReason.Explicit,
    completeness: {
      state: BranchAssociatedPullRequestCompletenessState.Complete,
      reasons: [],
      provenance: BranchAssociatedPullRequestProvenance.PersistedCloud,
    },
  };
}

function openPhaseAttribution(): BranchPhaseAttributionResult {
  const merged = completePhaseAttribution();
  const segments = merged.segments.map((segment) => ({
    ...segment,
    sessionId: "s2",
    startMs: segment.startMs + OPEN_PR_SHIFT_MS,
    endMs: segment.endMs + OPEN_PR_SHIFT_MS,
    estimatedCostUsd: segment.estimatedCostUsd * OPEN_PR_COST_SCALE,
  }));
  return {
    segments,
    rollups: merged.rollups.map((rollup) => ({
      ...rollup,
      estimatedCostUsd: rollup.estimatedCostUsd * OPEN_PR_COST_SCALE,
    })),
    coverage: {
      completeness: BranchPhaseAttributionCompleteness.Complete,
      subtotalUsd: segments.reduce(
        (sum, segment) => sum + segment.estimatedCostUsd,
        0
      ),
    },
  };
}

const mergedDetail: BranchPageDetail = {
  ...mergedBase,
  ...branchLevel,
  prTitle: mergedPullRequest.title,
  prBody: mergedPullRequest.body,
  selectedPullRequest: mergedPullRequest,
  associatedPullRequests: collectionSelecting(MERGED_PR_ID),
};

const openAttribution = openPhaseAttribution();
const openCostUsd = openAttribution.segments.reduce(
  (sum, segment) => sum + segment.estimatedCostUsd,
  0
);
const openChecks = completeSelectedPullRequestChecks({
  headSha: openPullRequest.headRefOid ?? "d".repeat(40),
  number: openPullRequest.number,
  url: openPullRequest.url ?? "",
});

const openDetail: BranchPageDetail = {
  ...mergedBase,
  ...branchLevel,
  status: BranchStatus.Open,
  prNumber: openPullRequest.number,
  prTitle: openPullRequest.title,
  prState: openPullRequest.state,
  prUrl: openPullRequest.url,
  checksStatus: ChecksStatus.Passing,
  checksPassed: null,
  checksTotal: 3,
  selectedPullRequestChecksProjection: {
    headSha: openPullRequest.headRefOid ?? "d".repeat(40),
    providerState: BranchViewChecksProviderState.Available,
    unavailableReason: null,
    totalCount: 3,
    truncated: false,
    items: [
      {
        id: "build",
        kind: BranchViewCheckKind.CheckRun,
        name: "Build",
        status: "COMPLETED",
        conclusion: "SUCCESS",
        targetUrl: null,
      },
    ],
  },
  selectedPullRequestChecks: openChecks,
  reviewDecision: openPullRequest.reviewDecision,
  additions: openPullRequest.additions ?? 0,
  deletions: openPullRequest.deletions ?? 0,
  filesChanged: openPullRequest.changedFiles ?? 0,
  prBody: openPullRequest.body,
  prBodyHtmlUrl: openPullRequest.url,
  headSha: openPullRequest.headRefOid,
  mergeCommitSha: null,
  mergedAt: null,
  closedAt: null,
  openedAt: openPullRequest.openedAt,
  linkedArtifacts: [{ slug: "FEA-1952" }],
  associatedPullRequests: collectionSelecting(OPEN_PR_ID),
  selectedPullRequest: openPullRequest,
  phaseAttribution: openAttribution,
  canonicalMetrics: calculateBranchDetailMetrics({
    attributedCostUsd: openCostUsd,
    phaseAttribution: openAttribution,
    selectedCycle: branchMetricCycleFromPullRequest(
      associatedItem(openPullRequest),
      openPullRequest.openedAt
    ),
    selectedPrAdditions: openPullRequest.additions ?? null,
    selectedPrDeletions: openPullRequest.deletions ?? null,
    selectedPrLocComplete: true,
  }),
};

const DETAIL_BY_PULL_REQUEST: Readonly<Record<string, BranchPageDetail>> = {
  [MERGED_PR_ID]: mergedDetail,
  [OPEN_PR_ID]: openDetail,
};

export const BRANCH_DESIGN_BASE_DETAIL = openDetail;

export function branchDesignDetailFor(pullRequestId: string): BranchPageDetail {
  return DETAIL_BY_PULL_REQUEST[pullRequestId] ?? openDetail;
}

const BRANCH_DESIGN_ARTIFACT: GenericArtifact = {
  id: `branch-design-${openDetail.id}`,
  slug: openDetail.branchName,
  title: openDetail.branchName,
  summary: "Fixture: the Branch Detail shell work.",
  kind: ArtifactKind.Branch,
  status: ArtifactStatus.Active,
  statusRaw: openDetail.status,
  owner: "Alice Fixture",
  ownerInitials: "AF",
  collaborators: ["Morgan Fixture", "Pascoe Fixture", "Sam Fixture"],
  repository: openDetail.repoFullName,
  project: null,
  tags: [],
  commentCount: 2,
  currentVersion: "1",
  updated: "2h ago",
  updatedAgoMinutes: 120,
  createdAgoDays: 1,
  aiSpend: BRANCH_SESSION_COST_USD,
  timeToReadyMinutes: 60,
  outcomeScore: 80,
  activityCount: 4,
  relationshipCount: openDetail.linkedArtifacts.length,
};

const FIRST_SESSION = BRANCH_SESSIONS[0];
const OPEN_CHANGES = {
  additions: openDetail.additions ?? 0,
  deletions: openDetail.deletions ?? 0,
};
function lifetimeLoc(
  pullRequest: BranchSelectedPullRequestDetail
): BranchMetricLocContribution {
  return {
    sourceEventId: `pull-request:${pullRequest.id}`,
    changeIdentity: pullRequest.id,
    branchId: openDetail.id,
    occurredAt: pullRequest.mergedAt ?? pullRequest.openedAt,
    additions: pullRequest.additions ?? null,
    deletions: pullRequest.deletions ?? null,
  };
}

const BRANCH_LIFETIME_METRICS = calculateBranchDetailMetrics({
  attributedCostUsd: BRANCH_SESSION_COST_USD,
  lifetimeLocContributions: [
    lifetimeLoc(mergedPullRequest),
    lifetimeLoc(openPullRequest),
  ],
  lifetimeLocCoverageComplete: true,
  phaseAttribution: openAttribution,
  qualifyingSessionCount: BRANCH_SESSIONS.length,
  selectedCycle: null,
  selectedPrAdditions: null,
  selectedPrDeletions: null,
  selectedPrLocComplete: false,
});

const BRANCH_ORIGIN_LABELS: Readonly<
  Record<BranchProvenance, string | undefined>
> = {
  [BranchProvenance.Agent]: "Agent",
  [BranchProvenance.Bot]: "Bot",
  [BranchProvenance.Human]: undefined,
};

const sumSessions = (
  key: "inputTokens" | "outputTokens" | "cacheReadTokens" | "cacheWriteTokens"
) => BRANCH_SESSIONS.reduce((sum, session) => sum + session[key], 0);

export const BRANCH_DESIGN_DETAILS_INPUT: BranchDetailsTabInput = {
  name: openDetail.branchName,
  status: openDetail.status,
  owner: BRANCH_DESIGN_ARTIFACT.owner,
  collaborators: BRANCH_DESIGN_ARTIFACT.collaborators,
  createdBy: FIRST_SESSION?.ownerUserName ?? BRANCH_DESIGN_ARTIFACT.owner,
  createdAt: FIRST_SESSION?.startedAt ?? "",
  updatedAt: BRANCH_SESSIONS.at(-1)?.endedAt ?? "",
  project: BRANCH_DESIGN_ARTIFACT.project,
  priority: null,
  dueDate: null,
  tags: BRANCH_DESIGN_ARTIFACT.tags,
  associated: [
    ...openDetail.linkedArtifacts.map((linked, index) =>
      detailsAssociatedRecord({
        end: DetailsLinkEnd.Target,
        href: null,
        linkType:
          index === 0 ? DetailsLinkType.Produces : DetailsLinkType.RelatesTo,
        name: "",
        slug: linked.slug,
      })
    ),
    ...BRANCH_SESSIONS.map((session) =>
      detailsAssociatedRecord({
        end: DetailsLinkEnd.Target,
        href: null,
        linkType: DetailsLinkType.Produces,
        name: session.name ?? "",
        slug: session.slug ?? session.sessionId,
        type: "SES",
      })
    ),
  ],
  repository: openDetail.repoFullName ?? "",
  pullRequest: {
    state: createElement(LifecycleBadgeChip, {
      badge: deriveLifecycleBadge({
        persisted: {
          prState: openPullRequest.state,
          status: openDetail.status,
        },
      }),
    }),
    href: openPullRequest.url,
    number: openPullRequest.number,
    title: openPullRequest.title ?? "",
  },
  checks: `${openDetail.checksTotal ?? 0}/${openDetail.checksTotal ?? 0} passing`,
  changes: OPEN_CHANGES,
  cost: formatCostPrecise(BRANCH_SESSION_COST_USD),
  locPerDollar: formatLocPerDollar(BRANCH_LIFETIME_METRICS.locPerDollar.value),
  sessions: BRANCH_SESSIONS.length,
  more: {
    baseBranch: openDetail.baseBranch ?? undefined,
    headSha: openDetail.branchHeadSha ?? undefined,
    origin:
      BRANCH_ORIGIN_LABELS[classifyBranchProvenance(openDetail.branchName)],
    filesChanged: openDetail.filesChanged ?? undefined,
    reviewDecision: openPullRequest.reviewDecision
      ? ReviewDecisionLabel[openPullRequest.reviewDecision]
      : undefined,
    prOpenedAt: openPullRequest.openedAt ?? undefined,
    tokens: {
      input: sumSessions("inputTokens"),
      output: sumSessions("outputTokens"),
      cacheRead: sumSessions("cacheReadTokens"),
      cacheWrite: sumSessions("cacheWriteTokens"),
    },
  },
};
