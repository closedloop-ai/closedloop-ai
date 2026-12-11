import { BranchShellView } from "@repo/app/branches/components/branch-shell-view";
import type { BranchCommentsControl } from "@repo/app/branches/components/branch-shell-view-props";
import { BranchDetailSignalRefresh } from "@repo/app/branches/components/detail/branch-detail-signal-refresh";
import { useBranchDetail } from "@repo/app/branches/hooks/use-branches";
import type { BranchBackLabel } from "@repo/app/branches/lib/branch-back-href";
import { classifyBranchDetailError } from "@repo/app/branches/lib/branch-detail-error";
import {
  getRouteForSlug,
  withOrgSlug,
} from "@repo/app/documents/lib/document-navigation";
import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import { readArtifactCommentThreadId } from "@repo/app/shared/lib/artifact-comment-href";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { useCallback } from "react";
import {
  detailTitleKey,
  usePublishDetailTitle,
} from "../../navigation/detail-title-context";
import { sessionDetailHref } from "../../navigation/route-table";
import { useDesktopAuth } from "../../shared-agent-sessions/desktop-auth-provider";
import { useDesktopIdentity } from "../../shared-agent-sessions/use-desktop-identity";
import { useWebAppOrigin } from "../../shared-agent-sessions/use-web-app-origin";
import { useDesktopBranchesConsumption } from "../../shared-branches/desktop-branches-consumption";
import { DesktopBranchesSource } from "../../shared-branches/desktop-branches-source";
import {
  DesktopGitHubConnectSurface,
  desktopGitHubConnectMessage,
} from "../../shared-branches/desktop-github-connect-copy";
import {
  BranchDetailWorkspaceOnlyState,
  isCloudBranchArtifactId,
} from "./branch-detail-workspace-only-state";
import {
  DesktopGitHubConnectState,
  useDesktopGitHubConnect,
} from "./use-desktop-github-connect";

export function BranchDetailView({
  branchId,
  backHref,
  backLabel,
  commentsControl,
}: {
  branchId: string;
  backHref: string;
  backLabel: BranchBackLabel;
  commentsControl?: BranchCommentsControl;
}) {
  return (
    <DesktopBranchesSource>
      <BranchDetailViewContent
        backHref={backHref}
        backLabel={backLabel}
        branchId={branchId}
        commentsControl={commentsControl}
      />
    </DesktopBranchesSource>
  );
}

function BranchDetailViewContent({
  branchId,
  backHref,
  backLabel,
  commentsControl,
}: {
  branchId: string;
  backHref: string;
  backLabel: BranchBackLabel;
  commentsControl?: BranchCommentsControl;
}) {
  const searchParams = useSearchParamsValue();
  const selectedThreadId = readArtifactCommentThreadId(searchParams);
  const { useCanonicalCloudSource } = useDesktopBranchesConsumption();
  const branchIsWorkspaceOnly =
    !useCanonicalCloudSource && isCloudBranchArtifactId(branchId);
  const detailQuery = useBranchDetail(branchId, {
    enabled: !branchIsWorkspaceOnly,
  });
  const { state: authState } = useDesktopAuth();
  const { identity } = useDesktopIdentity(authState.status, authState.userId);
  const { origin: webAppOrigin } = useWebAppOrigin();
  const { connectTarget, connectState } = useDesktopGitHubConnect({
    returnTo: `/branches/${branchId}`,
    connectAction: GitHubConnectAction.Connect,
  });
  const connectFeedback = desktopGitHubConnectMessage(
    connectState,
    DesktopGitHubConnectSurface.Panel
  );
  const getArtifactHref = useCallback(
    (slug: string) => {
      const route = getRouteForSlug(slug);
      const organizationSlug = identity?.organizationSlug;
      return route && organizationSlug && webAppOrigin
        ? `${webAppOrigin}${withOrgSlug(organizationSlug, route)}`
        : null;
    },
    [identity?.organizationSlug, webAppOrigin]
  );
  usePublishDetailTitle(
    detailTitleKey("branch", branchId),
    detailQuery.data?.branchName ?? null,
    !detailQuery.isLoading
  );

  if (branchIsWorkspaceOnly) {
    return (
      <BranchDetailWorkspaceOnlyState
        backHref={backHref}
        backLabel={backLabel}
      />
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <BranchDetailSignalRefresh branchId={branchId} />
      <BranchShellView
        backHref={backHref}
        backLabel={backLabel}
        branchId={branchId}
        commentsControl={commentsControl}
        detail={detailQuery.data}
        errorKind={classifyBranchDetailError(detailQuery.error)}
        getArtifactHref={getArtifactHref}
        getSessionHref={sessionDetailHref}
        githubConnect={{
          ...connectTarget,
          pending: connectState === DesktopGitHubConnectState.Pending,
          feedback: connectFeedback ? (
            <p role="status">{connectFeedback.message}</p>
          ) : null,
        }}
        isError={detailQuery.isError}
        isLoading={detailQuery.isLoading}
        key={branchId}
        onRefreshDetails={() => detailQuery.refetch()}
        selectedThreadId={selectedThreadId}
      />
    </div>
  );
}
