import type { ArtifactActivityFeedResult } from "@repo/api/src/types/artifact-activity-feed";
import {
  type ArtifactCollaboratorBatchResponse,
  CollaboratorArtifactType,
} from "@repo/api/src/types/artifact-collaborators";
import type {
  UpdateArtifactPriorityRequest,
  UpdateBranchPriorityResponse,
} from "@repo/api/src/types/artifact-priority-mutation";
import type {
  BranchAnalytics,
  BranchListResponse,
  BranchPageDetail,
  BranchPrCommentsResponse,
  BranchQueryFilters,
} from "@repo/api/src/types/branch";
import { BranchViewerScope } from "@repo/api/src/types/branch";
import type {
  BranchSelectedPullRequestIdentity,
  BranchSelectedPullRequestQuery,
} from "@repo/api/src/types/branch-associated-pull-request";
import {
  branchLastActiveCohortSchema,
  branchListCohortKey,
} from "@repo/api/src/types/branch-list-cohort";
import {
  BRANCH_LIST_GROUPS_PATH,
  BRANCH_LIST_INVALID_PAGE_RESPONSE_CODE,
  type BranchListGrouping,
  type BranchListGroupsResponse,
  BranchListPageMode,
  type BranchListStatusOrderingResponse,
} from "@repo/api/src/types/branch-list-contract";
import { branchListGroupsResponseSchema } from "@repo/api/src/types/branch-list-contract-schema";
import { BRANCH_LIST_COMPLETE_COHORT_PAGE_SIZE } from "@repo/api/src/types/branch-list-work-budget";
import type { BranchSelectedPullRequestDetailResponse } from "@repo/api/src/types/branch-selected-pull-request-detail";
import {
  BranchTraceCompletenessState,
  type BranchTraceResult,
  BranchTraceSessionHydrationState,
  type BranchTraceState,
  BranchTraceUnavailableReason,
  type MergedTraceItem,
  type NormalizedBranchTracePage,
  normalizeBranchTracePage,
  unavailableBranchTraceResult,
} from "@repo/api/src/types/branch-trace";
import type { BranchTracePageResult } from "@repo/api/src/types/branch-trace-paging";
import type { BranchUsageSummary } from "@repo/api/src/types/branch-usage";
import { ReadSource } from "@repo/api/src/types/read-source";
import { ApiError } from "../../shared/api/api-error";
import { readArtifactCollaborators } from "../../shared/lib/artifact-collaborators";
import { withReadSource } from "../../shared/lib/read-source";
import {
  type BranchActivityPageRequest,
  branchActivityPagePath,
} from "./branch-activity-page-path";
import {
  type BranchCustomFieldValuesRead,
  httpBranchCustomFieldValuesRead,
} from "./branch-custom-field-values";
import {
  readBranchDetailWithLazyChecks,
  readBranchSelectedPullRequestDetail,
} from "./branch-detail-read";
import { branchListPath, withQuery } from "./branch-request-path";
import { parseBranchServerPageResponse } from "./branch-server-page-response";
import { readBranchTracePage } from "./branch-trace-page";
import {
  type CompleteBranchListWork,
  readCompleteBranchListPages,
} from "./complete-branch-list-read";
import { readBranchListStatusOrdering } from "./server-page-data";

const BRANCH_TRACE_PAGE_LIMIT = 100;

export type { BranchQueryFilters } from "@repo/api/src/types/branch";

export type BranchesChange = { branchId?: string };

export type BranchListOptions = BranchQueryFilters & {
  forceRefresh?: boolean;
};

export type BranchDetailOptions = BranchSelectedPullRequestQuery & {
  forceRefresh?: boolean;
};

export type BranchCommentsOptions = BranchSelectedPullRequestQuery;

export type BranchTracePageOptions = BranchTraceOptions & { cursor?: string };

export type BranchTraceOptions = {
  signal?: AbortSignal;
};

export type BranchesDataSource = BranchCustomFieldValuesRead & {
  scope: string;
  supportsTags?: boolean;
  supportsProject?: boolean;
  supportsFavorites?: boolean;
  list(filters: BranchListOptions): Promise<BranchListResponse>;
  listGroups?(
    filters: BranchQueryFilters,
    grouping: BranchListGrouping
  ): Promise<BranchListGroupsResponse>;
  detail(id: string, options?: BranchDetailOptions): Promise<BranchPageDetail>;
  selectedPullRequestDetail?(
    id: string,
    selection: BranchSelectedPullRequestIdentity
  ): Promise<BranchSelectedPullRequestDetailResponse | BranchPageDetail>;
  collaborators?(
    artifactIds: readonly string[]
  ): Promise<ArtifactCollaboratorBatchResponse | null>;
  comments(
    id: string,
    options?: BranchCommentsOptions
  ): Promise<BranchPrCommentsResponse>;
  commentsFromDetail?(
    id: string,
    detail: BranchPageDetail,
    options?: BranchCommentsOptions
  ): BranchPrCommentsResponse | null;
  trace(id: string, options?: BranchTraceOptions): Promise<BranchTraceResult>;
  tracePage?(
    id: string,
    options?: BranchTracePageOptions
  ): Promise<BranchTracePageResult>;
  activityPage?(
    request: BranchActivityPageRequest
  ): Promise<ArtifactActivityFeedResult>;
  usage(filters: BranchQueryFilters): Promise<BranchUsageSummary>;
  analytics(filters: BranchQueryFilters): Promise<BranchAnalytics>;
  listStatusOrdering?(): Promise<BranchListStatusOrderingResponse | null>;
  subscribe?(onChange: (change: BranchesChange) => void): () => void;
  updatePriority?(
    id: string,
    input: UpdateArtifactPriorityRequest
  ): Promise<UpdateBranchPriorityResponse>;
};

type BranchesHttpClient = {
  get<T>(path: string, options?: RequestInit): Promise<T>;
  patch?<T>(path: string, body: unknown): Promise<T>;
};

export type BranchesHttpDataSourceOptions = {
  observeBranchListWork?: (work: CompleteBranchListWork) => void;
  canonicalListQuery?: boolean;
};

export function createHttpBranchesDataSource(
  api: BranchesHttpClient,
  options: BranchesHttpDataSourceOptions = {}
): BranchesDataSource {
  const patch = api.patch;
  return {
    scope: HTTP_BRANCHES_DATA_SOURCE_SCOPE,
    supportsTags: true,
    supportsProject: true,
    supportsFavorites: true,
    list: (filters) => getBranchList(api, filters, options),
    listGroups: (filters, grouping) =>
      getBranchListGroups(api, filters, grouping),
    detail: (id, options) => readBranchDetailWithLazyChecks(api, id, options),
    selectedPullRequestDetail: (id, selection) =>
      readBranchSelectedPullRequestDetail(api, id, selection),
    collaborators: (artifactIds) =>
      readArtifactCollaborators(
        api,
        CollaboratorArtifactType.Branch,
        artifactIds
      ),
    comments: (id, options) =>
      api.get<BranchPrCommentsResponse>(
        selectedPullRequestPath(`/branches/${id}/comments`, options)
      ),
    trace: (id, options) => getCompleteTrace(api, id, options),
    tracePage: (id, options) =>
      readBranchTracePage(
        api.get.bind(api),
        (branchId, traceOptions) =>
          getCompleteTrace(api, branchId, traceOptions),
        id,
        options
      ),
    activityPage: (request) =>
      api.get<ArtifactActivityFeedResult>(branchActivityPagePath(request)),
    ...httpBranchCustomFieldValuesRead(api),
    usage: (filters) =>
      api.get<BranchUsageSummary>(withQuery("/branches/usage", filters)),
    analytics: (filters) => getBranchAnalytics(api, filters),
    listStatusOrdering: () => readBranchListStatusOrdering(api),
    ...(patch
      ? {
          updatePriority: (id: string, input: UpdateArtifactPriorityRequest) =>
            patch<UpdateBranchPriorityResponse>(`/branches/${id}`, input),
        }
      : {}),
  };
}

async function getBranchList(
  api: BranchesHttpClient,
  filters: BranchListOptions,
  options: BranchesHttpDataSourceOptions
): Promise<BranchListResponse> {
  const response = await getCompleteBranchList(api, filters, options);
  return filters.pageMode === BranchListPageMode.Server
    ? parseCurrentServerPage(response)
    : response;
}

async function getBranchListGroups(
  api: BranchesHttpClient,
  filters: BranchQueryFilters,
  grouping: BranchListGrouping
): Promise<BranchListGroupsResponse> {
  const parsed = branchListGroupsResponseSchema.safeParse(
    await api.get<unknown>(
      withQuery(BRANCH_LIST_GROUPS_PATH, { ...filters, ...grouping })
    )
  );
  if (!parsed.success) {
    throw new ApiError(
      "Branches groups response is invalid.",
      502,
      BRANCH_LIST_INVALID_PAGE_RESPONSE_CODE
    );
  }
  return parsed.data;
}

function getBranchAnalytics(
  api: BranchesHttpClient,
  filters: BranchQueryFilters
): Promise<BranchAnalytics> {
  return api.get<BranchAnalytics>(withQuery("/branches/analytics", filters));
}

function parseCurrentServerPage(
  response: BranchListResponse
): BranchListResponse {
  try {
    return parseBranchServerPageResponse(response);
  } catch {
    throw new ApiError(
      "Branches server page response is invalid.",
      502,
      BRANCH_LIST_INVALID_PAGE_RESPONSE_CODE
    );
  }
}

function selectedPullRequestPath(
  path: string,
  selection?: BranchSelectedPullRequestQuery
): string {
  if (
    selection?.repositoryFullName === undefined ||
    selection.pullRequestNumber === undefined
  ) {
    return path;
  }
  const searchParams = new URLSearchParams({
    repositoryFullName: selection.repositoryFullName,
    pullRequestNumber: String(selection.pullRequestNumber),
  });
  return `${path}?${searchParams.toString()}`;
}

async function getCompleteBranchList(
  api: BranchesHttpClient,
  filters: BranchQueryFilters,
  options: BranchesHttpDataSourceOptions
): Promise<BranchListResponse> {
  if (filters.limit !== undefined || filters.offset !== undefined) {
    return withReadSource(
      await api.get<BranchListResponse>(
        branchListPath(filters, options.canonicalListQuery)
      ),
      ReadSource.Cloud
    );
  }

  let refusedSnapshotRetryCount = 0;
  const { pages, work } = await readCompleteBranchListPages(
    (offset, listSnapshot) =>
      getBranchListPage(api, filters, offset, listSnapshot, options, () => {
        refusedSnapshotRetryCount += 1;
      })
  );
  options.observeBranchListWork?.({
    ...work,
    requestCount: work.requestCount + refusedSnapshotRetryCount,
  });
  const firstPage = pages[0];
  if (!firstPage) {
    throw new RangeError("Branches list returned no first page");
  }
  const items: BranchListResponse["items"] = [];
  const total = firstPage.total;
  let viewerScope: BranchListResponse["viewerScope"] | undefined;
  let readSource: ReadSource = ReadSource.Cloud;

  for (const response of pages) {
    items.push(...response.items);
    viewerScope = response.viewerScope;
    if (response.readSource) {
      readSource = response.readSource;
    }
  }

  const lastActiveCohort = consistentLastActiveCohort(pages, filters);
  return {
    items,
    total,
    viewerScope: viewerScope ?? BranchViewerScope.Organization,
    hasMore: false,
    readSource,
    ...(lastActiveCohort ? { lastActiveCohort } : {}),
  };
}

async function getCompleteTrace(
  api: BranchesHttpClient,
  id: string,
  options?: BranchTraceOptions
): Promise<BranchTraceResult> {
  try {
    const firstPage = normalizeBranchTracePage(
      await getTracePage(api, completeTracePath(id), options?.signal)
    );
    if (!firstPage || firstPage.metadataReason) {
      return getPaginatedTrace(api, id, options);
    }
    return getPaginatedTrace(api, id, options, firstPage);
  } catch (error) {
    if (options?.signal?.aborted || isAbortError(error)) {
      throw error;
    }
    if (shouldFallbackFromCompleteTraceFailure(error)) {
      return getPaginatedTrace(api, id, options);
    }
    return degradedTraceResult([], null, pageFailureReason(error));
  }
}

async function getPaginatedTrace(
  api: BranchesHttpClient,
  id: string,
  options?: BranchTraceOptions,
  firstPage?: NormalizedBranchTracePage
): Promise<BranchTraceResult> {
  const items: MergedTraceItem[] = [];
  let offset = 0;
  let hasMore = true;
  let traceState: BranchTraceState | null = null;
  let sawLegacyMetadata = false;
  let nextPage = firstPage;

  try {
    while (hasMore) {
      const page =
        nextPage ??
        normalizeBranchTracePage(
          await getTracePage(api, tracePagePath(id, offset), options?.signal)
        );
      nextPage = undefined;
      if (!page) {
        return degradedTraceResult(
          items,
          traceState,
          BranchTraceUnavailableReason.Malformed
        );
      }
      const metadata = reconcileTracePageMetadata(
        page,
        traceState,
        sawLegacyMetadata,
        id
      );
      if (metadata.degraded) {
        const degradedItems = metadata.retainPageItems
          ? [...items, ...page.items]
          : items;
        return degradedTraceResult(
          degradedItems,
          metadata.traceState,
          metadata.reason
        );
      }
      items.push(...page.items);
      traceState = metadata.traceState;
      sawLegacyMetadata = metadata.sawLegacyMetadata;
      if (page.hasMore && page.items.length === 0) {
        return degradedTraceResult(
          items,
          traceState,
          BranchTraceUnavailableReason.PageFailure
        );
      }
      offset += page.items.length;
      hasMore = page.hasMore;
    }
  } catch (error) {
    if (options?.signal?.aborted || isAbortError(error)) {
      throw error;
    }
    return degradedTraceResult(items, traceState, pageFailureReason(error));
  }

  if (!traceState) {
    return unavailableBranchTraceResult(
      items,
      BranchTraceUnavailableReason.LegacyResponse
    );
  }
  if (sawLegacyMetadata) {
    return degradedTraceResult(
      items,
      traceState,
      BranchTraceUnavailableReason.LegacyResponse
    );
  }
  return { items, ...traceState };
}

function reconcileTracePageMetadata(
  page: NormalizedBranchTracePage,
  traceState: BranchTraceState | null,
  sawLegacyMetadata: boolean,
  requestedBranchId: string
): {
  traceState: BranchTraceState | null;
  sawLegacyMetadata: boolean;
  degraded?: true;
  reason: BranchTraceUnavailableReason;
  retainPageItems: boolean;
} {
  const pageIsLegacy =
    page.metadataReason === BranchTraceUnavailableReason.LegacyResponse;
  const sawLegacy = sawLegacyMetadata || pageIsLegacy;
  if (
    page.branchId !== requestedBranchId ||
    page.viewerScope !== BranchViewerScope.Organization
  ) {
    return {
      traceState,
      sawLegacyMetadata: sawLegacy,
      degraded: true,
      reason: BranchTraceUnavailableReason.Malformed,
      retainPageItems: false,
    };
  }
  if (page.metadataReason && !pageIsLegacy) {
    return {
      traceState: traceState ?? page.traceState,
      sawLegacyMetadata: sawLegacy,
      degraded: true,
      reason: page.metadataReason,
      retainPageItems: pageItemsBelongToLoadedSessions(
        page.items,
        traceState ?? page.traceState
      ),
    };
  }
  if (
    page.traceState &&
    (sawLegacy ||
      (traceState && !traceStatesEqual(traceState, page.traceState)))
  ) {
    return {
      traceState,
      sawLegacyMetadata: sawLegacy,
      degraded: true,
      reason: BranchTraceUnavailableReason.PageFailure,
      retainPageItems: pageItemsBelongToLoadedSessions(
        page.items,
        traceState ?? page.traceState
      ),
    };
  }
  const effectiveState = traceState ?? page.traceState;
  if (
    effectiveState &&
    !pageItemsBelongToLoadedSessions(page.items, effectiveState)
  ) {
    return {
      traceState,
      sawLegacyMetadata: sawLegacy,
      degraded: true,
      reason: BranchTraceUnavailableReason.Malformed,
      retainPageItems: false,
    };
  }
  return {
    traceState: effectiveState,
    sawLegacyMetadata: sawLegacy,
    reason: BranchTraceUnavailableReason.Unknown,
    retainPageItems: true,
  };
}

function pageItemsBelongToLoadedSessions(
  items: readonly MergedTraceItem[],
  traceState: BranchTraceState | null
): boolean {
  if (!traceState) {
    return false;
  }
  const loadedSessionIds = new Set(
    traceState.sessions
      .filter(
        (session) => session.state === BranchTraceSessionHydrationState.Loaded
      )
      .map((session) => session.identity.artifactId)
  );
  return items.every((item) => loadedSessionIds.has(item.sessionId));
}

function tracePagePath(id: string, offset: number): string {
  return `/branches/${id}/trace?limit=${BRANCH_TRACE_PAGE_LIMIT}&offset=${offset}`;
}

function completeTracePath(id: string): string {
  return `/branches/${id}/trace?complete=true`;
}

function getTracePage(
  api: BranchesHttpClient,
  path: string,
  signal?: AbortSignal
): Promise<unknown> {
  return signal ? api.get<unknown>(path, { signal }) : api.get<unknown>(path);
}

function shouldFallbackFromCompleteTraceFailure(error: unknown): boolean {
  if (!(error instanceof ApiError)) {
    return true;
  }
  return !isTerminalCompleteTraceStatus(error.status);
}

function isTerminalCompleteTraceStatus(status: number): boolean {
  return status === 401 || status === 403 || status === 429;
}

function degradedTraceResult(
  items: MergedTraceItem[],
  traceState: BranchTraceState | null,
  reason: BranchTraceUnavailableReason
): BranchTraceResult {
  if (!traceState) {
    return unavailableBranchTraceResult(items, reason);
  }
  const observedSessionIds = new Set(items.map((item) => item.sessionId));
  const sessions = traceState.sessions.map((session) => {
    if (
      session.state === BranchTraceSessionHydrationState.Loaded &&
      !observedSessionIds.has(session.identity.artifactId)
    ) {
      return {
        identity: session.identity,
        state: BranchTraceSessionHydrationState.Unavailable,
        reason,
      } as const;
    }
    return session;
  });
  const state =
    items.length > 0
      ? BranchTraceCompletenessState.Incomplete
      : BranchTraceCompletenessState.Unavailable;
  const truncation: { eventsTruncated?: true } = traceState.completeness
    .eventsTruncated
    ? { eventsTruncated: true }
    : {};
  return {
    items,
    sessions,
    qualifyingSessionCount: traceState.qualifyingSessionCount,
    completeness: { state, reason, ...truncation },
    aggregateCompleteness: { state, reason, ...truncation },
  };
}

function traceStatesEqual(
  left: BranchTraceState,
  right: BranchTraceState
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function pageFailureReason(error: unknown): BranchTraceUnavailableReason {
  if (error instanceof ApiError && error.status === 401) {
    return BranchTraceUnavailableReason.Authentication;
  }
  if (error instanceof ApiError && error.status === 403) {
    return BranchTraceUnavailableReason.Permission;
  }
  return BranchTraceUnavailableReason.PageFailure;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

async function getBranchListPage(
  api: BranchesHttpClient,
  filters: BranchQueryFilters,
  offset: number,
  listSnapshot: string | undefined,
  options: BranchesHttpDataSourceOptions,
  onRefusedSnapshotRetry: () => void
): Promise<BranchListResponse> {
  const pageFilters = {
    ...filters,
    limit: BRANCH_LIST_COMPLETE_COHORT_PAGE_SIZE,
    offset,
  };
  if (listSnapshot === undefined) {
    return api.get<BranchListResponse>(
      branchListPath(pageFilters, options.canonicalListQuery)
    );
  }
  try {
    return await api.get<BranchListResponse>(
      branchListPath(
        { ...pageFilters, listSnapshot },
        options.canonicalListQuery
      )
    );
  } catch (error) {
    // ISS-10386: during a rolling deploy or rollback an older `/branches`
    // replica refuses the unknown param at its strict boundary; re-read the
    // page without it, which is the per-page instant that replica serves.
    if (error instanceof ApiError && error.status === 400) {
      onRefusedSnapshotRetry();
      return api.get<BranchListResponse>(
        branchListPath(pageFilters, options.canonicalListQuery)
      );
    }
    throw error;
  }
}

function consistentLastActiveCohort(
  pages: readonly BranchListResponse[],
  filters: BranchQueryFilters
): BranchListResponse["lastActiveCohort"] {
  const parsed = pages.map((page) =>
    branchLastActiveCohortSchema.safeParse(page.lastActiveCohort)
  );
  if (parsed.some((result) => !result.success)) {
    return;
  }
  const cohorts = parsed.flatMap((result) =>
    result.success ? [result.data] : []
  );
  const first = cohorts[0];
  if (
    !first ||
    first.cohortKey !== branchListCohortKey(filters) ||
    cohorts.some((cohort) => JSON.stringify(cohort) !== JSON.stringify(first))
  ) {
    return;
  }
  return first;
}

export const HTTP_BRANCHES_DATA_SOURCE_SCOPE = "http";
