import type { Route } from "@playwright/test";
import {
  type BranchAnalytics,
  BranchKpiState,
  type BranchListResponse,
  type BranchPageDetail,
  type BranchPrCommentsResponse,
  type BranchRow,
  BranchStatus,
  type BranchUsageSummary,
  BranchViewerScope,
} from "@repo/api/src/types/branch";
import {
  BRANCH_LIST_SERVER_PAGE_SIZE,
  BRANCH_LIST_SERVER_PAGE_SIZE_OPTIONS,
  BranchListPageMode,
  BranchListSortDirection,
  BranchListSortKey,
  type BranchServerPageQuery,
} from "@repo/api/src/types/branch-list-contract";
import { GitHubPRState } from "@repo/api/src/types/github-status";
import { buildBranchServerPage } from "@repo/lib/branches/branch-list-page";
import { emptySyncedBranchComments } from "./branch-comments-fixture";
import { BranchFixtureSubResource } from "./branch-detail-path";
import { success } from "./mock-users";

export const ACME_BRANCH_NAME = "feature/acme-branches";
export const BRANCH_ID = "branch-1";
export const BASE_TIME = new Date(
  Date.now() - 24 * 60 * 60 * 1000
).toISOString();
export const BASE_TIME_PLUS_20_MIN = new Date(
  new Date(BASE_TIME).getTime() + 20 * 60 * 1000
).toISOString();

export function makeBranchRow(overrides: Partial<BranchRow> = {}): BranchRow {
  return {
    additions: 42,
    ahead: null,
    baseBranch: "main",
    behind: null,
    branchName: ACME_BRANCH_NAME,
    checksPassed: null,
    checksStatus: null,
    checksTotal: null,
    deletions: 8,
    estimatedCostUsd: 12.34,
    filesChanged: 5,
    id: BRANCH_ID,
    lastActivityAt: BASE_TIME,
    multiPrWarning: false,
    owner: "Ada",
    prNumber: 123,
    prState: null,
    prTitle: "Wire web branches",
    prUrl: "https://github.com/acme/app/pull/123",
    repoFullName: "acme/app",
    reviewDecision: null,
    sessionIds: ["session-1"],
    status: BranchStatus.Open,
    ...overrides,
  };
}

export function makeDetail(
  overrides: Partial<BranchPageDetail> = {}
): BranchPageDetail {
  const sessions =
    overrides.id === "no-sessions"
      ? []
      : [
          {
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            endedAt: BASE_TIME_PLUS_20_MIN,
            estimatedCostUsd: 1.23,
            harness: "codex",
            inputTokens: 100,
            isPrimary: true,
            name: "Session one",
            outputTokens: 200,
            ownerUserName: null,
            sessionId: "session-1",
            slug: null,
            startedAt: BASE_TIME,
          },
        ];
  return {
    ...makeBranchRow(),
    closedAt: null,
    commits: [],
    headSha: null,
    leadTime: { firstActivityT: null, idleSpans: [], lastActivityT: null },
    linkedArtifacts: [],
    linkedPrNumbers: [123],
    mergeCommitSha: null,
    mergedAt: null,
    mergedTrace: [],
    openedAt: BASE_TIME,
    prBody: "PR body",
    prBodyHtmlUrl: "https://github.com/acme/app/pull/123",
    selectedPullRequest: {
      additions: 42,
      authorLogin: null,
      baseRefName: null,
      body: "PR body",
      changedFiles: 5,
      closedAt: null,
      deletions: 8,
      headRefOid: null,
      id: "acme/app#123",
      isDraft: false,
      mergeCommitSha: null,
      mergedAt: null,
      number: 123,
      openedAt: BASE_TIME,
      repositoryFullName: "acme/app",
      reviewDecision: null,
      state: GitHubPRState.Open,
      title: "Wire web branches",
      url: "https://github.com/acme/app/pull/123",
    },
    sessions,
    ...overrides,
  };
}

export function makeListResponse(
  items: BranchRow[],
  query: BranchServerPageQuery = wholeFixtureQuery(items.length)
): BranchListResponse {
  const page = buildBranchServerPage(items, query, new Date().toISOString());
  const response: BranchListResponse = {
    ...page,
    viewerScope: BranchViewerScope.Organization,
    hasMore: page.pageInfo.offset + page.items.length < page.total,
  };
  GENERIC_LIST_RESPONSES.add(response);
  return response;
}

export function isGenericListResponse(response: BranchListResponse): boolean {
  return GENERIC_LIST_RESPONSES.has(response);
}

export function makeUsage(): BranchUsageSummary {
  return {
    apiEstimatedCost: 0,
    byActor: [],
    hourBuckets: [],
    phaseStacks: [],
    subscriptionEstimatedCost: 0,
    totalBranches: 1,
    totalCacheReadTokens: 0,
    totalCacheWriteTokens: 0,
    totalEstimatedCost: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    viewerScope: BranchViewerScope.Organization,
  };
}

export function makeAnalytics(): BranchAnalytics {
  const kpi = {
    baseline30d: null,
    deltaPct: null,
    state: BranchKpiState.Available,
    value: 1,
  };
  return {
    activeBranchCount: kpi,
    activePrCount: kpi,
    buildVsReworkSplit: {
      buildPct: 100,
      reworkPct: 0,
      state: BranchKpiState.Available,
    },
    leadTimeForChangeMs: kpi,
    locPerDollar: kpi,
    medianPrSize: kpi,
    medianTimeToMergeMs: kpi,
    mergeRate: kpi,
    mergedCount: kpi,
    totalSpendUsd: kpi,
    viewerScope: BranchViewerScope.Organization,
  };
}

export function makeComments(branchId: string): BranchPrCommentsResponse {
  return emptySyncedBranchComments({
    branchId,
    prNumber: 123,
    prUrl: "https://github.com/acme/app/pull/123",
    providerProofedAt: BASE_TIME,
  });
}

export const BRANCHES_SURFACE_SUB_RESOURCES = [
  BranchFixtureSubResource.Comments,
  BranchFixtureSubResource.SelectedPullRequest,
  BranchFixtureSubResource.Trace,
  BranchFixtureSubResource.TraceComments,
] as const;

export async function fulfillBranchSubResource(
  route: Route,
  subResource: BranchFixtureSubResource,
  branchId: string,
  trace?: () => readonly unknown[] | Promise<readonly unknown[]>
): Promise<void> {
  const bodies: Record<BranchFixtureSubResource, () => Promise<void>> = {
    [BranchFixtureSubResource.Comments]: () =>
      fulfillMockedApi(route, () => makeComments(branchId)),
    [BranchFixtureSubResource.SelectedPullRequest]: () =>
      route.fulfill({
        body: JSON.stringify({
          error: "Selected pull request evidence unavailable",
          success: false,
        }),
        contentType: "application/json",
        status: 503,
      }),
    [BranchFixtureSubResource.Trace]: () =>
      fulfillMockedApi(route, async () => ({
        items: await (trace?.() ?? []),
        total: 0,
      })),
    [BranchFixtureSubResource.TraceComments]: () =>
      fulfillMockedApi(route, () => []),
  };
  await bodies[subResource]();
}

export async function fulfillMockedApi<T>(
  route: Route,
  value: () => T | Promise<T>
) {
  try {
    await route.fulfill({
      body: JSON.stringify(success(await value())),
      contentType: "application/json",
      status: 200,
    });
  } catch (error) {
    if (error instanceof MockApiFailure) {
      await route.fulfill({
        body: JSON.stringify({ error: error.message, success: false }),
        contentType: "application/json",
        status: error.status,
      });
      return;
    }
    throw error;
  }
}

export class MockApiFailure extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const GENERIC_LIST_RESPONSES = new WeakSet<BranchListResponse>();

function wholeFixtureQuery(itemCount: number): BranchServerPageQuery {
  return {
    pageMode: BranchListPageMode.Server,
    limit:
      BRANCH_LIST_SERVER_PAGE_SIZE_OPTIONS.find((size) => size >= itemCount) ??
      BRANCH_LIST_SERVER_PAGE_SIZE_OPTIONS.at(-1) ??
      BRANCH_LIST_SERVER_PAGE_SIZE,
    offset: 0,
    sortKey: BranchListSortKey.LastActivity,
    sortDir: BranchListSortDirection.Desc,
  };
}
