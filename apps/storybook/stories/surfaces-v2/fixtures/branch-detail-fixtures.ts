import type { ArtifactActivityFeedItem } from "@repo/api/src/types/artifact-activity-feed";
import {
  BranchCommentsFailureReason,
  BranchCommentsState,
  type BranchPageDetail,
  BranchPrCommentKind,
  type BranchPrCommentsResponse,
  BranchStatus,
  BranchViewerScope,
} from "@repo/api/src/types/branch";
import {
  BranchMetricAvailability,
  BranchMetricPullRequestOutcome,
  type BranchMetricSelectedCycle,
} from "@repo/api/src/types/branch-metrics";
import { selectBranchPullRequestDetail } from "@repo/api/src/types/branch-selected-pull-request-detail";
import {
  type BranchSelectedPullRequestFile,
  BranchSelectedPullRequestFileCompleteness,
  type BranchSelectedPullRequestFilesResponse,
  BranchSelectedPullRequestGrossTotalAvailability,
  BranchSelectedPullRequestReadAvailability,
} from "@repo/api/src/types/branch-selected-pull-request-files";
import {
  BranchTraceCompletenessState,
  type BranchTraceResponse,
  BranchTraceSessionHydrationState,
  type MergedTraceItem,
} from "@repo/api/src/types/branch-trace";
import { CommentSurface } from "@repo/api/src/types/comment";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { CommentPolicyKey } from "@repo/api/src/types/comment-capabilities";
import {
  CommentSyncStatus,
  commentApiPaths,
} from "@repo/api/src/types/comment-thread-dto";
import { SelectedPullRequestFileStatus } from "@repo/api/src/types/selected-pull-request-evidence";
import {
  completeSelectedPullRequest,
  completeSelectedPullRequestChecks,
  populatedDetail,
} from "@repo/app/branches/components/branch-story-metric-fixtures";
import {
  type BranchLifecycleState,
  branchLifecycleDetail,
  branchLifecycleDetailForPullRequest,
} from "@repo/app/branches/components/detail-design/branch-lifecycle-design-fixtures";
import { BRANCH_LIFECYCLE_AS_OF } from "@repo/app/branches/components/detail-design/branch-lifecycle-design-kpis";
import { BRANCH_EXAMPLE_ROWS } from "@repo/app/documents/components/artifact-activity/activity-example-timelines.fixtures";
import {
  type ActivityTimelineRow,
  ActivityTimelineRowKind,
} from "@repo/app/documents/components/artifact-activity/activity-timeline";
import {
  capabilitiesFor,
  githubThread,
  makeComment,
  NO_PERMISSIONS,
} from "@repo/app/shared/components/comments/comments-pane.fixtures";
import { createCommentsHttpFixture } from "@repo/app/shared/storybook/comments-http-fixture";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { liveAppShellRoutes } from "./live-app-fixtures";

const populated = populatedDetail();
export const branchDetailFixture: BranchPageDetail = {
  ...populated,
  artifactId: populated.id,
};

export const BRANCH_DETAIL_ID = branchDetailFixture.id;

const selectedPullRequest = completeSelectedPullRequest();
const prUrl =
  selectedPullRequest.url ??
  `https://github.com/${selectedPullRequest.repositoryFullName}/pull/${selectedPullRequest.number}`;

export function branchCommentsFixture(
  state: BranchCommentsState = BranchCommentsState.Populated
): BranchPrCommentsResponse {
  const hasComments =
    state === BranchCommentsState.Populated ||
    state === BranchCommentsState.StaleMixed ||
    state === BranchCommentsState.OverLimitTruncated;
  const stale = state === BranchCommentsState.StaleMixed;
  return {
    branchId: BRANCH_DETAIL_ID,
    budget: {
      bodyTruncatedCount: 0,
      maxBodyBytes: 16_384,
      maxComments: 100,
      maxResponseBytes: 524_288,
      omittedComments: state === BranchCommentsState.OverLimitTruncated ? 5 : 0,
      pageSize: 50,
      providerTruncated: state === BranchCommentsState.OverLimitTruncated,
      responseTruncated: false,
    },
    comments: hasComments
      ? [
          {
            author: {
              avatarUrl: null,
              displayName: "Priya Shah",
              login: "priya-shah",
              profileUrl: null,
            },
            body: "Can we include the desktop parity case in the validation?",
            bodyTruncated: false,
            createdAt: "2026-06-17T12:30:00.000Z",
            id: "comment-1",
            inReplyToId: null,
            kind: BranchPrCommentKind.Issue,
            line: null,
            path: null,
            providerCommentId: "101",
            providerNodeId: "IC_1",
            providerUrl: `${prUrl}#issuecomment-101`,
            resolved: null,
            stale,
            threadId: null,
            updatedAt: null,
          },
        ]
      : [],
    failureReason:
      state === BranchCommentsState.ProviderError
        ? BranchCommentsFailureReason.ProviderUnavailable
        : undefined,
    mixedProjection: stale,
    prNumber: selectedPullRequest.number,
    prUrl,
    providerProofedAt:
      state === BranchCommentsState.UnsyncedUnknown
        ? null
        : "2026-06-17T12:30:00.000Z",
    repositoryFullName: selectedPullRequest.repositoryFullName,
    stale,
    state,
  };
}

function file(
  path: string,
  additions: number,
  deletions: number
): BranchSelectedPullRequestFile {
  return {
    additions,
    changes: additions + deletions,
    deletions,
    path,
    providerStatus: "modified",
    status: SelectedPullRequestFileStatus.Modified,
  };
}

const files = [
  file("packages/app/branches/branch-detail.tsx", 100, 10),
  file("packages/app/branches/branch-detail.css", 60, 8),
  file("e2e/branch-details.spec.ts", 20, 6),
];

export const branchFilesFixture: BranchSelectedPullRequestFilesResponse = {
  status: BranchSelectedPullRequestReadAvailability.Available,
  value: {
    counts: {
      expected: files.length,
      loaded: files.length,
      providerExpected: files.length,
      providerReturned: files.length,
    },
    coverage: {
      completeness: BranchSelectedPullRequestFileCompleteness.Complete,
      reasons: [],
    },
    files,
    grossTotals: {
      additions: {
        availability: BranchSelectedPullRequestGrossTotalAvailability.Available,
        completeness: BranchSelectedPullRequestFileCompleteness.Complete,
        value: 180,
      },
      deletions: {
        availability: BranchSelectedPullRequestGrossTotalAvailability.Available,
        completeness: BranchSelectedPullRequestFileCompleteness.Complete,
        value: 24,
      },
    },
    identity: {
      githubId: "PR_kwDO_story_1270",
      number: selectedPullRequest.number,
      repositoryFullName: selectedPullRequest.repositoryFullName,
      url: prUrl,
    },
    pagination: {
      pageSize: 100,
      pagesFetched: 1,
      providerMaximum: 500,
      reachedProviderMaximum: false,
    },
    revision: {
      baseSha: "a".repeat(40),
      headSha: selectedPullRequest.headRefOid ?? "b".repeat(40),
    },
  },
};

function traceItems(): MergedTraceItem[] {
  const items: MergedTraceItem[] = [
    {
      actor: { harness: "claude", name: "alice" },
      sessionId: "s1",
      t: "2026-06-17T09:00:00.000Z",
      type: "sessionstart",
    },
  ];
  const steps = [
    [
      "Lay out the branch detail header and properties.",
      "Added the header, properties panel and PR selector.",
    ],
    [
      "Wire the files changed panel to the selected PR.",
      "The files panel now reads the selected pull request's files.",
    ],
    [
      "Add the desktop parity case to the e2e spec.",
      "Extended the branch details spec with the desktop parity case.",
    ],
  ] as const;
  steps.forEach(([prompt, reply], index) => {
    items.push(
      {
        actorName: "alice",
        cumCostUsd: index * 0.6,
        sessionId: "s1",
        t: new Date(Date.UTC(2026, 5, 17, 9, index * 10)).toISOString(),
        text: prompt,
        tMs: index * 600_000,
        type: "prompt",
      },
      {
        actorName: "claude",
        cumCostUsd: index * 0.6 + 0.4,
        sessionId: "s1",
        t: new Date(Date.UTC(2026, 5, 17, 9, index * 10 + 6)).toISOString(),
        text: reply,
        tMs: index * 600_000 + 360_000,
        type: "say",
      }
    );
  });
  items.push({ sessionId: "s1", text: "Session ended", type: "end" });
  return items;
}

export const branchTraceFixture: BranchTraceResponse = {
  branchId: BRANCH_DETAIL_ID,
  hasMore: false,
  items: traceItems(),
  traceState: {
    aggregateCompleteness: { state: BranchTraceCompletenessState.Complete },
    completeness: { state: BranchTraceCompletenessState.Complete },
    qualifyingSessionCount: 1,
    sessions: [
      {
        identity: {
          artifactId: "s1",
          name: "Scaffold the shell",
          navigableRef: "sess-one",
          slug: "sess-one",
        },
        state: BranchTraceSessionHydrationState.Loaded,
      },
    ],
  },
  viewerScope: BranchViewerScope.Organization,
};

/** The reads the live Branch Detail makes, answered for `detail`. */
export function branchDetailRoutes(
  detail: BranchPageDetail = branchDetailFixture,
  comments: BranchPrCommentsResponse = branchCommentsFixture()
): FixtureRoute[] {
  const base = `/branches/${detail.id}`;
  return [
    ...liveAppShellRoutes,
    { method: "GET", path: `${base}/comments`, respond: () => comments },
    {
      method: "GET",
      path: `${base}/selected-pull-request/files`,
      respond: () => branchFilesFixture,
    },
    {
      method: "GET",
      path: `${base}/selected-pull-request/checks`,
      respond: () => completeSelectedPullRequestChecks(),
    },
    ...branchUnifiedCommentsRoutes(detail, comments),
    {
      method: "GET",
      path: `${base}/trace`,
      respond: () => {
        if (detail.sessions.length > 0) {
          return { ...branchTraceFixture, branchId: detail.id };
        }
        return {
          ...branchTraceFixture,
          branchId: detail.id,
          items: [],
          traceState: {
            ...branchTraceFixture.traceState,
            qualifyingSessionCount: 0,
            sessions: [],
          },
        };
      },
    },
    activityFeedRoute(`${base}/activity`, BRANCH_EXAMPLE_ROWS),
    { method: "GET", path: base, respond: () => detail },
  ];
}

export const branchDetailApiRoutes = branchDetailRoutes();

export const longReviewBranchDetail: BranchPageDetail = {
  ...branchDetailFixture,
  branchName:
    "feature/iss-4473-comprehensive-branch-details-with-selected-pull-request-history",
  repoFullName:
    "closedloop-ai/customer-platform-with-an-intentionally-long-repository-name",
  status: BranchStatus.Review,
};

function branchUnifiedCommentsRoutes(
  detail: BranchPageDetail,
  comments: BranchPrCommentsResponse
): FixtureRoute[] {
  const artifactId = detail.artifactId ?? detail.id;
  const api = createCommentsHttpFixture({
    [artifactId]: { artifactId, policyKey: CommentPolicyKey.NativeBranch },
    s1: {
      artifactId: "session-artifact-s1",
      policyKey: CommentPolicyKey.NativeSession,
    },
  });
  const threads = comments.comments.map((comment) => {
    const thread = githubThread(comment.id, {
      artifactId,
      surface: CommentSurface.BranchDetail,
      anchor: { kind: CommentAnchorKind.Artifact },
      provider: {
        linkOut: comment.providerUrl ?? undefined,
        repositoryFullName: comments.repositoryFullName,
        pullRequestNumber: comments.prNumber ?? undefined,
        stale: comment.stale,
      },
      comments: [
        makeComment({
          id: comment.id,
          threadId: comment.id,
          body: comment.body,
          permissions: NO_PERMISSIONS,
          author: {
            id: comment.author.login,
            name: comment.author.displayName ?? comment.author.login,
            avatarUrl: comment.author.avatarUrl,
          },
        }),
      ],
    });
    return comment.stale && thread.sync
      ? { ...thread, sync: { ...thread.sync, state: CommentSyncStatus.Failed } }
      : thread;
  });
  api.threadsByArtifact.set(artifactId, threads);
  let status = 200;
  if (comments.state === BranchCommentsState.ProviderError) {
    status = 503;
  } else if (comments.state === BranchCommentsState.ForbiddenMismatch) {
    status = 403;
  }
  return [
    {
      method: "GET",
      path: commentApiPaths.artifactComments(artifactId),
      status,
      respond: ({ searchParams }) => {
        if (comments.state === BranchCommentsState.UnsyncedUnknown) {
          return new Promise(() => undefined);
        }
        const nextPage = searchParams.has("cursor");
        const surface = searchParams.get("surface");
        const held = (api.threadsByArtifact.get(artifactId) ?? []).filter(
          (thread) => !surface || thread.surface === surface
        );
        return {
          artifactId,
          capabilities: capabilitiesFor(CommentPolicyKey.NativeBranch),
          nextCursor:
            !nextPage &&
            comments.budget.providerTruncated &&
            surface !== CommentSurface.BranchTimeline
              ? "provider-page-2"
              : null,
          threads: nextPage ? [] : held,
        };
      },
    },
    ...api.routes,
  ];
}

/**
 * One page, newest first, of the activity rows among `rows` (given oldest
 * first, as the example timelines are written), answered at `path`.
 */
export function activityFeedRoute(
  path: string,
  rows: readonly ActivityTimelineRow[]
): FixtureRoute {
  const items: ArtifactActivityFeedItem[] = rows
    .flatMap((row) =>
      row.kind === ActivityTimelineRowKind.Activity ? [row.item.event] : []
    )
    .reverse();
  return {
    method: "GET",
    path,
    respond: () => ({ items, nextCursor: null }),
  };
}

export function branchLifecycleLiveRoutes(
  state: BranchLifecycleState,
  variant: (detail: BranchPageDetail) => BranchPageDetail = (detail) => detail,
  selectedVariant: (detail: BranchPageDetail) => BranchPageDetail = variant
): FixtureRoute[] {
  const detail = variant(branchLifecycleDetail(state));
  const base = `/branches/${detail.id}`;
  return [
    { method: "GET", path: base, respond: () => shiftToNow(state, detail) },
    {
      method: "GET",
      path: `${base}/selected-pull-request`,
      respond: ({ searchParams }) => {
        const selected = shiftToNow(
          state,
          selectedVariant(
            branchLifecycleDetailForPullRequest(
              state,
              `${searchParams.get("repositoryFullName")}#${searchParams.get("pullRequestNumber")}`
            )
          )
        );
        return {
          ...selectBranchPullRequestDetail(selected),
          canonicalMetricCycle: selectedCycle(selected),
        };
      },
    },
    ...branchDetailRoutes(detail),
  ];
}

function selectedCycle(
  detail: BranchPageDetail
): BranchMetricSelectedCycle | undefined {
  const pullRequest = detail.selectedPullRequest;
  const metrics = detail.canonicalMetrics;
  if (!(pullRequest && metrics)) {
    return undefined;
  }
  const merged = pullRequest.mergedAt !== null;
  const span = merged ? metrics.leadTimeMs : metrics.abandonmentTimeMs;
  const terminalAt = merged ? pullRequest.mergedAt : pullRequest.closedAt;
  if (
    terminalAt === null ||
    span?.state !== BranchMetricAvailability.Complete ||
    span.value === null
  ) {
    return undefined;
  }
  return {
    cycleId: pullRequest.id,
    openedAt: pullRequest.openedAt,
    terminalAt,
    outcome: merged
      ? BranchMetricPullRequestOutcome.Merged
      : BranchMetricPullRequestOutcome.ClosedUnmerged,
    successfulPushes: [
      {
        cycleId: pullRequest.id,
        occurredAt: new Date(Date.parse(terminalAt) - span.value).toISOString(),
      },
    ],
  };
}

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

const EPOCH_MS_KEYS = new Set([
  "endMs",
  "endT",
  "firstActivityT",
  "lastActivityT",
  "occurredAtMs",
  "startMs",
  "startT",
]);

function shiftToNow(
  state: BranchLifecycleState,
  detail: BranchPageDetail
): BranchPageDetail {
  const shift = Date.now() - Date.parse(BRANCH_LIFECYCLE_AS_OF[state]);
  const shifted = structuredClone(detail);
  shiftInPlace(shifted, shift);
  return shifted;
}

function shiftInPlace(node: object, shift: number): void {
  for (const [key, value] of Object.entries(node)) {
    if (typeof value === "string" && ISO_INSTANT.test(value)) {
      Reflect.set(node, key, new Date(Date.parse(value) + shift).toISOString());
    } else if (typeof value === "number" && EPOCH_MS_KEYS.has(key)) {
      Reflect.set(node, key, value + shift);
    } else if (value !== null && typeof value === "object") {
      shiftInPlace(value, shift);
    }
  }
}
