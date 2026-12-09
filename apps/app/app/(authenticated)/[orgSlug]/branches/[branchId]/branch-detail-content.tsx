"use client";

import { GitHubConnectReturnStatus } from "@repo/api/src/types/github-status";
import {
  BranchRefreshState,
  useAutoClearBranchRefreshState,
} from "@repo/app/branches/components/branch-refresh-status";
import { BranchShellView } from "@repo/app/branches/components/branch-shell-view";
import { BranchCommentsPaneToggle } from "@repo/app/branches/components/comments/branch-comments-pane-toggle";
import { useBranchCommentsControl } from "@repo/app/branches/components/comments/use-branch-comments-control";
import { BranchDetailSignalRefresh } from "@repo/app/branches/components/detail/branch-detail-signal-refresh";
import {
  GitHubConnectReturnNotice,
  GitHubConnectReturnVariant,
} from "@repo/app/branches/components/github-connect-return-notice";
import { useBranchDetail } from "@repo/app/branches/hooks/use-branches";
import {
  resolveBranchBackHref,
  resolveBranchBackLabel,
} from "@repo/app/branches/lib/branch-back-href";
import { classifyBranchDetailError } from "@repo/app/branches/lib/branch-detail-error";
import {
  getRouteForSlug,
  withOrgSlug,
} from "@repo/app/documents/lib/document-navigation";
import { usePostConnectBackfill } from "@repo/app/github/hooks/use-post-connect-backfill";
import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import { useFeatureFlagEnabled } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { useDocumentTitle } from "@repo/app/shared/hooks/use-document-title";
import { readArtifactCommentThreadId } from "@repo/app/shared/lib/artifact-comment-href";
import { SESSIONS_BRANCHES_TAB_TITLES_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import {
  NAV_FROM_PARAM,
  NavReferrerSurface,
  resolveNavReferrerSurface,
} from "@repo/app/shared/lib/nav-referrer";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { useCallback, useMemo, useState } from "react";
import { Header } from "@/app/(authenticated)/components/header";
import { useGitHubAuthorizeHref } from "@/hooks/use-github-authorize-href";
import { useOrgSlug } from "@/hooks/use-org-slug";
import { claimPostConnectBackfill } from "@/lib/github-post-connect-backfill";

export function BranchDetailContent({
  branchId,
  embedded = false,
}: {
  branchId: string;
  embedded?: boolean;
}) {
  const orgSlug = useOrgSlug();
  const searchParams = useSearchParamsValue();
  const queryIdentity = useMemo(
    () => ({ cacheScope: `org:${orgSlug}` }),
    [orgSlug]
  );
  const [refreshState, setRefreshState] = useState<BranchRefreshState>(
    BranchRefreshState.Idle
  );
  const commentsControl = useBranchCommentsControl(branchId);
  useAutoClearBranchRefreshState(refreshState, setRefreshState);
  const detailQuery = useBranchDetail(branchId, undefined, queryIdentity);
  const branchesHref = `/${orgSlug}/branches`;
  const sessionsHref = `/${orgSlug}/sessions`;
  const referrerSurface = resolveNavReferrerSurface(
    searchParams.get(NAV_FROM_PARAM)
  );
  const backHref = resolveBranchBackHref({
    branchesHref,
    from: referrerSurface,
    sessionsHref,
  });
  const backLabel = resolveBranchBackLabel({
    from: referrerSurface,
    sessionsHref,
  });
  const getSessionHref = useCallback(
    (sessionId: string) => `/${orgSlug}/sessions/${sessionId}`,
    [orgSlug]
  );
  const getArtifactHref = useCallback(
    (slug: string) => withOrgSlug(orgSlug, getRouteForSlug(slug)),
    [orgSlug]
  );
  const githubStatus = searchParams.get("github");
  const connectHref = useGitHubAuthorizeHref({
    returnTo: `/${orgSlug}/branches/${branchId}`,
  });
  const selectedThreadId = readArtifactCommentThreadId(searchParams);
  const title = detailQuery.data?.branchName ?? "Branch";
  const tabTitlesEnabled = useFeatureFlagEnabled(
    SESSIONS_BRANCHES_TAB_TITLES_FEATURE_FLAG_KEY
  );
  useDocumentTitle(tabTitlesEnabled && !embedded ? title : null);
  const errorKind = classifyBranchDetailError(detailQuery.error);

  const handleBackfillStartError = useCallback(() => {
    setRefreshState(BranchRefreshState.Error);
  }, []);
  const claimBackfillStart = useCallback(
    () => claimPostConnectBackfill(orgSlug),
    [orgSlug]
  );
  usePostConnectBackfill({
    claimStart: claimBackfillStart,
    enabled: githubStatus === GitHubConnectReturnStatus.Connected,
    onError: handleBackfillStartError,
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <BranchDetailSignalRefresh
        branchId={branchId}
        queryIdentity={queryIdentity}
      />
      {embedded ? null : (
        <Header
          breadcrumbs={[
            referrerSurface === NavReferrerSurface.Inbox
              ? { label: "Inbox", href: `/${orgSlug}/inbox` }
              : { label: backLabel, href: backHref },
            { label: title },
          ]}
          suppressPageHeading
        >
          <BranchCommentsPaneToggle toggleRef={commentsControl.toggleRef} />
        </Header>
      )}
      <GitHubConnectReturnNotice
        status={githubStatus}
        variant={GitHubConnectReturnVariant.Detail}
      />
      <BranchShellView
        backHref={backHref}
        backLabel={backLabel}
        branchId={branchId}
        commentsControl={commentsControl}
        detail={detailQuery.data}
        errorKind={errorKind}
        getArtifactHref={getArtifactHref}
        getSessionHref={getSessionHref}
        githubConnect={{
          action: GitHubConnectAction.Connect,
          href: connectHref,
        }}
        isError={detailQuery.isError}
        isLoading={detailQuery.isLoading}
        onRefreshDetails={() => detailQuery.refetch()}
        queryIdentity={queryIdentity}
        refreshState={refreshState}
        selectedThreadId={selectedThreadId}
      />
    </div>
  );
}
