import {
  CollaboratorArtifactType,
  unavailableArtifactCollaboratorBatchResponse,
} from "@repo/api/src/types/artifact-collaborators";
import type { UpdateArtifactPriorityRequest } from "@repo/api/src/types/artifact-priority-mutation";
import {
  BranchCommentsState,
  type BranchPageDetail,
} from "@repo/api/src/types/branch";
import { BranchListPageMode } from "@repo/api/src/types/branch-list-contract";
import { BranchMetricAvailability } from "@repo/api/src/types/branch-metrics";
import {
  BranchSelectedPullRequestChecksAvailability,
  BranchSelectedPullRequestChecksUnavailableSource,
} from "@repo/api/src/types/branch-selected-pull-request-checks";
import {
  BranchTraceUnavailableReason,
  normalizeBranchTraceResult,
  unavailableBranchTraceResult,
} from "@repo/api/src/types/branch-trace";
import { buildBranchListQueryIpcRequest } from "@repo/api/src/types/list-query-client-requests";
import type { ListQueryExpression } from "@repo/api/src/types/list-query-expression";
import { ReadSource } from "@repo/api/src/types/read-source";
import { SelectedPullRequestEvidenceUnavailableReason } from "@repo/api/src/types/selected-pull-request-evidence";
import { parseBranchServerPageResponse } from "@repo/app/branches/data-source/branch-server-page-response";
import type {
  BranchesChange,
  BranchesDataSource,
} from "@repo/app/branches/data-source/branches-data-source";
import { buildLocalCommentsResponse } from "@repo/app/branches/lib/local-pr-comments";
import { ApiError } from "@repo/app/shared/api/api-error";
import { withReadSource } from "@repo/app/shared/lib/read-source";
import {
  LOCAL_BRANCH_READ,
  SHARED_BRANCHES_NOT_FOUND_CODE,
  SHARED_BRANCHES_SOURCE_ERROR_CODE,
  SHARED_BRANCHES_TRANSIENT_ERROR_CODE,
} from "../../shared/shared-branches-contract";
import { resolveLocalPriorityWrite } from "../shared/local-priority-write";
import { runSource } from "../shared/run-source";
import type { DesktopApi } from "../types/desktop-api";

type DesktopLocalBranchesApi = Pick<DesktopApi, "branchesApi"> &
  Partial<Pick<DesktopApi, "onDbChanged">>;

export function createLocalBranchesDataSource(
  desktopApi: DesktopLocalBranchesApi
): BranchesDataSource {
  const sanitize = <T>(run: () => Promise<T>) =>
    runSource(
      run,
      "Branches source failed.",
      SHARED_BRANCHES_SOURCE_ERROR_CODE,
      SHARED_BRANCHES_TRANSIENT_ERROR_CODE
    );

  return {
    scope: "local",
    list: async (filters) => {
      const response = await sanitize(() =>
        desktopApi.branchesApi.list(localReadRequest(withListQuery(filters)))
      );
      return withReadSource(
        filters.pageMode === BranchListPageMode.Server
          ? parseLocalServerPage(response)
          : response,
        ReadSource.Local
      );
    },
    detail: async (id, options) => {
      const data = await sanitize(() =>
        desktopApi.branchesApi.detail(detailRequest(id, options))
      );
      if (!data) {
        throw new ApiError(
          "Branch not found.",
          404,
          SHARED_BRANCHES_NOT_FOUND_CODE
        );
      }
      return suppressMismatchedSelectedPullRequest(data, options);
    },
    collaborators: async (artifactIds) =>
      unavailableArtifactCollaboratorBatchResponse(
        CollaboratorArtifactType.Branch,
        artifactIds
      ),
    comments: async (id, options) => {
      const detail = await sanitize(() =>
        desktopApi.branchesApi.detail(detailRequest(id, options))
      );
      if (!detail) {
        throw new ApiError(
          "Branch not found.",
          404,
          SHARED_BRANCHES_NOT_FOUND_CODE
        );
      }
      return localCommentsFromDetail(id, detail, options);
    },
    commentsFromDetail: (id, detail, options) =>
      matchesRequestedBranch(id, detail)
        ? localCommentsFromDetail(id, detail, options)
        : null,
    trace: async (id, options) => {
      try {
        options?.signal?.throwIfAborted();
        const result = normalizeBranchTraceResult(
          await desktopApi.branchesApi.trace(id)
        );
        options?.signal?.throwIfAborted();
        return result;
      } catch (error) {
        if (options?.signal?.aborted) {
          options.signal.throwIfAborted();
        }
        if (isAbortError(error)) {
          throw error;
        }
        return unavailableBranchTraceResult(
          [],
          BranchTraceUnavailableReason.Unknown
        );
      }
    },
    usage: (filters) =>
      sanitize(() => desktopApi.branchesApi.usage(localReadRequest(filters))),
    analytics: (filters) =>
      sanitize(() =>
        desktopApi.branchesApi.analytics(localReadRequest(filters))
      ),
    subscribe: createBranchChangeSubscription(desktopApi),
    ...localBranchPriorityWrite(desktopApi, sanitize),
  };
}

function parseLocalServerPage(value: unknown) {
  try {
    return parseBranchServerPageResponse(value);
  } catch {
    throw new ApiError(
      "Branches server page response is invalid.",
      500,
      SHARED_BRANCHES_SOURCE_ERROR_CODE
    );
  }
}

function detailRequest(
  id: string,
  options: Parameters<BranchesDataSource["detail"]>[1]
) {
  if (!options) {
    return { id, ...LOCAL_BRANCH_READ };
  }
  return {
    id,
    ...LOCAL_BRANCH_READ,
    ...(options.forceRefresh ? { forceRefresh: true } : {}),
    ...(options.repositoryFullName === undefined
      ? {}
      : { repositoryFullName: options.repositoryFullName }),
    ...(options.pullRequestNumber === undefined
      ? {}
      : { pullRequestNumber: options.pullRequestNumber }),
  };
}

export function suppressMismatchedSelectedPullRequest(
  detail: BranchPageDetail,
  selection:
    | {
        repositoryFullName?: string;
        pullRequestNumber?: number;
      }
    | undefined
): BranchPageDetail {
  if (
    selection?.repositoryFullName === undefined ||
    selection.pullRequestNumber === undefined
  ) {
    return detail;
  }
  const selected = detail.selectedPullRequest;
  if (
    selected?.repositoryFullName === selection.repositoryFullName &&
    selected.number === selection.pullRequestNumber
  ) {
    return detail;
  }
  return {
    ...detail,
    selectedPullRequest: null,
    selectedPullRequestChecks: {
      status: BranchSelectedPullRequestChecksAvailability.Unavailable,
      source: BranchSelectedPullRequestChecksUnavailableSource.Evidence,
      reason: SelectedPullRequestEvidenceUnavailableReason.MalformedResponse,
    },
    prNumber: null,
    prState: null,
    prTitle: null,
    prUrl: null,
    reviewDecision: null,
    prBody: null,
    prBodyHtmlUrl: null,
    headSha: null,
    mergeCommitSha: null,
    mergedAt: null,
    closedAt: null,
    openedAt: null,
    additions: null,
    deletions: null,
    filesChanged: null,
    checksStatus: null,
    checksPassed: null,
    checksTotal: null,
    reviewedParticipants: [],
    reviewedParticipantsTruncated: false,
    ...(detail.canonicalMetrics
      ? {
          canonicalMetrics: {
            ...detail.canonicalMetrics,
            locPerDollar: unavailableMetric(),
            leadTimeMs: unavailableMetric(),
            abandonmentTimeMs: unavailableMetric(),
            idleTimeMs: unavailableMetric(),
          },
        }
      : {}),
  };
}

function unavailableMetric() {
  return {
    state: BranchMetricAvailability.Unavailable,
    value: null,
  } as const;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function createBranchChangeSubscription(
  desktopApi: DesktopLocalBranchesApi
): BranchesDataSource["subscribe"] {
  const onDbChanged = desktopApi.onDbChanged;
  if (!onDbChanged) {
    return undefined;
  }

  return (onChange: (change: BranchesChange) => void) =>
    onDbChanged(() => onChange({}));
}

function localBranchPriorityWrite(
  desktopApi: DesktopLocalBranchesApi,
  sanitize: <T>(run: () => Promise<T>) => Promise<T>
): Pick<BranchesDataSource, "updatePriority"> {
  const updatePriority = desktopApi.branchesApi?.updatePriority?.bind(
    desktopApi.branchesApi
  );
  if (!updatePriority) {
    return {};
  }
  return {
    updatePriority: async (
      id: string,
      input: UpdateArtifactPriorityRequest
    ) => {
      const result = await sanitize(() => updatePriority({ ...input, id }));
      const priority = resolveLocalPriorityWrite(
        result,
        () =>
          new ApiError("Branch not found.", 404, SHARED_BRANCHES_NOT_FOUND_CODE)
      );
      return { id, priority };
    },
  };
}

function localReadRequest<T extends object>(
  request: T | undefined
): T & typeof LOCAL_BRANCH_READ {
  return { ...request, ...LOCAL_BRANCH_READ } as T & typeof LOCAL_BRANCH_READ;
}

function withListQuery<TFilters extends Readonly<Record<string, unknown>>>(
  filters: TFilters
): TFilters | (Partial<TFilters> & { listQuery: ListQueryExpression }) {
  return buildBranchListQueryIpcRequest(filters) ?? filters;
}

function matchesRequestedBranch(id: string, detail: BranchPageDetail) {
  return detail.id === id || detail.artifactId === id;
}

function localCommentsFromDetail(
  id: string,
  detail: BranchPageDetail,
  options: Parameters<BranchesDataSource["comments"]>[1]
) {
  const resolved = suppressMismatchedSelectedPullRequest(detail, options);
  return buildLocalCommentsResponse({
    branchId: id,
    state: BranchCommentsState.UnsyncedUnknown,
    prNumber: resolved.prNumber,
    prUrl: resolved.prUrl,
  });
}
