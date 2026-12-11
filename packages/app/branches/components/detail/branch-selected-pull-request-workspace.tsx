"use client";

import type {
  BranchPageDetail,
  BranchPrCommentsResponse,
} from "@repo/api/src/types/branch";
import type { BranchSelectedPullRequestIdentity } from "@repo/api/src/types/branch-associated-pull-request";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@repo/design-system/components/ui/alert";
import { Button } from "@repo/design-system/components/ui/button";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { type ReactNode, useEffect, useRef } from "react";
import {
  useBranchesDataSourceScope,
  useBranchesQueryContext,
} from "../../data-source/provider";
import { branchQueryCacheScope } from "../../hooks/branch-query-keys";
import { useBranchSelectedPullRequestDetail } from "../../hooks/use-branch-selected-pull-request-detail";
import { useBranchSelectedPullRequestFiles } from "../../hooks/use-branch-selected-pull-request-files";
import type { BranchesQueryIdentity } from "../../hooks/use-branches";
import { useBranchComments } from "../../hooks/use-branches";
import type { BranchGitHubConnectTarget } from "../branch-shell-view-props";
import { BRANCHES_RETRY_LABEL } from "../branches-empty-state";
import { BranchCommentsSignalRefresh } from "./branch-comments-signal-refresh";
import { BranchFilesChangedPanel } from "./branch-files-changed-panel";
import { BranchLifecycleArtifactLayout } from "./branch-lifecycle-artifact-layout";

export type BranchSelectedPullRequestWorkspaceProps = {
  branchId: string;
  detail: BranchPageDetail;
  getArtifactHref?: (slug: string) => string | null;
  githubConnect?: BranchGitHubConnectTarget;
  onRefreshDetails?: () => unknown;
  onSelectionChange?: (
    selection: BranchSelectedPullRequestIdentity | null
  ) => void;
  onCommentsContextChange?: (context: {
    comments?: BranchPrCommentsResponse;
    error: boolean;
    loading: boolean;
    pullRequestKey: string | null;
  }) => void;
  queryIdentity?: BranchesQueryIdentity;
  selection?: BranchSelectedPullRequestIdentity | null;
};

export function BranchSelectedPullRequestWorkspace({
  branchId,
  detail,
  getArtifactHref,
  githubConnect,
  onRefreshDetails,
  onSelectionChange = () => undefined,
  onCommentsContextChange,
  queryIdentity,
  selection = null,
}: BranchSelectedPullRequestWorkspaceProps) {
  const selectedDetailQuery = useBranchSelectedPullRequestDetail(
    branchId,
    detail,
    selection,
    queryIdentity
  );
  const selectedDetail = selection ? selectedDetailQuery.data : detail;
  const isSwitching = selection !== null && selectedDetailQuery.isPending;
  const selectionMatches = matchesSelection(selectedDetail, selection);
  const selectionError =
    selection !== null &&
    (selectedDetailQuery.isError ||
      (selectedDetailQuery.isSuccess && !selectionMatches));
  const commentsEnabled = !selection || selectionMatches;
  const commentsQuery = useBranchComments(
    branchId,
    { enabled: commentsEnabled },
    queryIdentity,
    selection ?? undefined
  );
  const selectedId = selection
    ? selectionId(selection)
    : (detail.selectedPullRequest?.id ??
      detail.associatedPullRequests?.selectedId ??
      null);
  const selectedPullRequest = selectedDetail?.selectedPullRequest;
  const filesQuery = useBranchSelectedPullRequestFiles(
    {
      branchId,
      repositoryFullName: selectedPullRequest?.repositoryFullName ?? "",
      pullRequestNumber: selectedPullRequest?.number ?? 0,
    },
    { enabled: Boolean(selectedPullRequest && selectionMatches) },
    queryIdentity
  );
  const selectedPullRequestKey = resolveSelectedPullRequestKey(
    selection,
    selectedPullRequest
  );
  const queryContext = useBranchesQueryContext(queryIdentity);
  const cacheScope = branchQueryCacheScope(queryContext.queryIdentity);
  const sourceScope = useBranchesDataSourceScope();
  const refreshOwner = useRef<unknown>(null);
  useEffect(() => {
    refreshOwner.current = {
      branchId,
      cacheScope,
      queryClient: queryContext.queryClient,
      selectedPullRequestKey,
      sourceScope,
    };
    return () => {
      refreshOwner.current = null;
    };
  }, [
    branchId,
    cacheScope,
    queryContext.queryClient,
    selectedPullRequestKey,
    sourceScope,
  ]);
  useEffect(() => {
    onCommentsContextChange?.({
      comments: commentsQuery.data,
      error: selectionError || commentsQuery.isError,
      loading: isSwitching || commentsQuery.isLoading,
      pullRequestKey: selectedPullRequestKey,
    });
  }, [
    commentsQuery.data,
    commentsQuery.isError,
    commentsQuery.isLoading,
    isSwitching,
    onCommentsContextChange,
    selectionError,
    selectedPullRequestKey,
  ]);

  const settledDetail =
    selectionError || isSwitching ? null : (selectedDetail ?? null);
  const lifecycleDetail = settledDetail ?? detail;
  const layout = (
    <BranchLifecycleArtifactLayout
      branch={detail}
      cycleDetail={settledDetail}
      detail={lifecycleDetail}
      filesPanel={
        <BranchFilesChangedPanel
          branchId={branchId}
          detail={lifecycleDetail}
          filesError={filesQuery.isError}
          filesLoading={filesQuery.isLoading}
          filesResponse={filesQuery.data}
          filesUpdatedAt={filesQuery.dataUpdatedAt}
          githubConnect={githubConnect}
          onRefreshDetails={() =>
            refreshDetailsThenFiles({
              onRefreshDetails,
              refetchFiles: () => filesQuery.refetch(),
              refetchSelectedDetail: selection
                ? () => selectedDetailQuery.refetch()
                : null,
              refreshOwner,
            })
          }
          onRetry={() => filesQuery.refetch()}
          queryIdentity={queryIdentity}
        />
      }
      getArtifactHref={getArtifactHref}
      now={Date.now()}
      onSelectionChange={onSelectionChange}
      pullRequestGroup={lifecyclePullRequestGroup({
        isSwitching,
        selectionError,
        selectionUnavailable: (
          <SelectedPullRequestUnavailable
            onRetry={() => selectedDetailQuery.refetch()}
            retrying={selectedDetailQuery.isFetching}
          />
        ),
      })}
      selectedId={selectedId}
      selectorDisabled={selectedDetailQuery.isFetching}
    />
  );

  return (
    <>
      <BranchCommentsSignalRefresh
        branchId={branchId}
        dataLoadedAt={() => commentsQuery.dataUpdatedAt || undefined}
        onCommentsChanged={() =>
          commentsEnabled ? commentsQuery.refetch() : Promise.resolve()
        }
      />
      <section
        aria-label={
          settledDetail ? selectedPanelLabel(settledDetail) : undefined
        }
      >
        {layout}
      </section>
    </>
  );
}

function matchesSelection(
  detail: BranchPageDetail | undefined,
  selection: BranchSelectedPullRequestIdentity | null
): boolean {
  if (!selection) {
    return true;
  }
  const selected = detail?.selectedPullRequest;
  return (
    selected !== undefined &&
    selected !== null &&
    selected.repositoryFullName === selection.repositoryFullName &&
    selected.number === selection.pullRequestNumber
  );
}

function selectionId(selection: BranchSelectedPullRequestIdentity): string {
  return `${selection.repositoryFullName}#${selection.pullRequestNumber}`;
}

function resolveSelectedPullRequestKey(
  selection: BranchSelectedPullRequestIdentity | null,
  selectedPullRequest: BranchPageDetail["selectedPullRequest"]
): string | null {
  if (selection) {
    return selectionId(selection);
  }
  if (selectedPullRequest) {
    return `${selectedPullRequest.repositoryFullName}#${selectedPullRequest.number}`;
  }
  return null;
}

function selectedPanelLabel(detail: BranchPageDetail): string {
  const number = detail.selectedPullRequest?.number ?? detail.prNumber;
  return number == null
    ? "Branch evidence"
    : `Branch and pull request #${number} evidence`;
}

function SelectedPullRequestUnavailable({
  onRetry,
  retrying,
}: {
  onRetry: () => unknown;
  retrying: boolean;
}) {
  return (
    <Alert className="mt-5" variant="error">
      <AlertTitle>Pull request details unavailable</AlertTitle>
      <AlertDescription>
        The selected pull request could not be verified. Branch-level values
        remain available.
        <Button
          className="mt-2"
          disabled={retrying}
          onClick={onRetry}
          size="sm"
          type="button"
          variant="outline"
        >
          {BRANCHES_RETRY_LABEL}
        </Button>
      </AlertDescription>
    </Alert>
  );
}

function lifecyclePullRequestGroup({
  isSwitching,
  selectionError,
  selectionUnavailable,
}: {
  isSwitching: boolean;
  selectionError: boolean;
  selectionUnavailable: ReactNode;
}): ReactNode | undefined {
  if (isSwitching) {
    return (
      <div
        aria-label="Loading selected pull request"
        className="mt-6 space-y-3"
        role="status"
      >
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  return selectionError ? selectionUnavailable : undefined;
}

async function refreshDetailsThenFiles({
  onRefreshDetails,
  refetchFiles,
  refetchSelectedDetail,
  refreshOwner,
}: {
  onRefreshDetails?: () => unknown;
  refetchFiles: () => Promise<unknown>;
  refetchSelectedDetail: (() => Promise<{ isError: boolean }>) | null;
  refreshOwner: { current: unknown };
}): Promise<void> {
  const owner = refreshOwner.current;
  if (refetchSelectedDetail) {
    const refreshed = await refetchSelectedDetail();
    if (refreshed.isError) {
      return;
    }
  } else {
    await onRefreshDetails?.();
  }
  if (owner === null || owner !== refreshOwner.current) {
    return;
  }
  await refetchFiles();
}
