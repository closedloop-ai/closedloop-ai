import type { SessionLinkedArtifact } from "@repo/api/src/types/agent-session";
import { OnboardingAnalyticsPageName } from "@repo/api/src/types/onboarding-analytics";
import { classifySessionDetailError } from "@repo/app/agents/components/detail/agent-session-detail-states";
import { AgentSessionShellView } from "@repo/app/agents/components/detail/agent-session-shell-view";
import { useAgentSessionDetail } from "@repo/app/agents/hooks/use-agent-sessions";
import {
  readTranscriptFileKey,
  readTranscriptInvocationAnchor,
  withTranscriptFileParam,
} from "@repo/app/agents/lib/session-transcript-href";
import { readArtifactCommentThreadId } from "@repo/app/shared/lib/artifact-comment-href";
import { NavReferrerSurface } from "@repo/app/shared/lib/nav-referrer";
import { usePageViewedEvent } from "@repo/app/shared/observability/use-page-viewed-event";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { Profiler, useCallback } from "react";
import { DesktopAuthStatus } from "../../../shared/contracts";
import { RendererRenderView } from "../../../shared/render-commit-event";
import { useMarkThreadViewed } from "../../hooks/use-mark-thread-viewed";
import { useTranscriptNeverExpected } from "../../hooks/use-transcript-never-expected";
import {
  detailTitleKey,
  usePublishDetailTitle,
} from "../../navigation/detail-title-context";
import {
  agentDetailHref,
  branchDetailHref,
} from "../../navigation/route-table";
import { buildArtifactWebHref } from "../../shared-agent-sessions/artifact-web-href";
import { DesktopAppCoreMode } from "../../shared-agent-sessions/desktop-app-core-mode";
import { useDesktopAppCoreMode } from "../../shared-agent-sessions/desktop-app-core-provider";
import { useDesktopAuth } from "../../shared-agent-sessions/desktop-auth-provider";
import { desktopSessionDetailHref } from "../../shared-agent-sessions/session-hrefs";
import { useDesktopIdentity } from "../../shared-agent-sessions/use-desktop-identity";
import { useWebAppOrigin } from "../../shared-agent-sessions/use-web-app-origin";
import { useDesktopBranchesConsumption } from "../../shared-branches/desktop-branches-consumption";
import {
  resolveSessionsDetailCause,
  useRenderCommitInstrumentation,
} from "./use-render-commit-instrumentation";
import { useSessionDetailDeadEndTelemetry } from "./use-sessions-dead-end-telemetry";

export function SessionDetailView({
  backHref,
  sessionId,
}: {
  backHref: string;
  sessionId: string;
}) {
  const sessionQuery = useAgentSessionDetail(sessionId);
  usePageViewedEvent(OnboardingAnalyticsPageName.SessionDetail, {
    ready: sessionQuery.isSuccess,
  });
  useMarkThreadViewed(sessionQuery.data?.externalSessionId ?? sessionId);
  const searchParams = useSearchParamsValue();
  const { state: authState } = useDesktopAuth();
  const { identity, isResolved: identityResolved } = useDesktopIdentity(
    authState.status,
    authState.userId
  );
  const organizationSlug = identity?.organizationSlug ?? null;
  const { origin: webAppOrigin, isResolved: originResolved } =
    useWebAppOrigin();
  const canBuildArtifactHref = Boolean(organizationSlug && webAppOrigin);
  const artifactHrefPending = !(
    canBuildArtifactHref ||
    (identityResolved && originResolved)
  );
  const buildArtifactHref = useCallback(
    (artifact: SessionLinkedArtifact) =>
      organizationSlug && webAppOrigin
        ? buildArtifactWebHref(webAppOrigin, organizationSlug, artifact)
        : null,
    [organizationSlug, webAppOrigin]
  );
  useSessionDetailDeadEndTelemetry({
    error: sessionQuery.error,
    errorKind: classifySessionDetailError(sessionQuery.error),
    hasSession: Boolean(sessionQuery.data),
    isError: sessionQuery.isError,
    isLoading: sessionQuery.isLoading,
  });
  const transcriptFileKey = readTranscriptFileKey(searchParams);
  const invocationAnchor = readTranscriptInvocationAnchor(searchParams);
  const selectedThreadId = readArtifactCommentThreadId(searchParams);
  const buildTranscriptFileHref = useCallback(
    (fileKey: string) =>
      withTranscriptFileParam(
        desktopSessionDetailHref({ id: sessionId }),
        fileKey
      ),
    [sessionId]
  );
  const getBranchHref = useCallback(
    (branchArtifactId: string) =>
      branchDetailHref(branchArtifactId, NavReferrerSurface.Session),
    []
  );
  const sessionsReadCloud =
    useDesktopAppCoreMode() === DesktopAppCoreMode.Cloud;
  const branchesReadCloud =
    useDesktopBranchesConsumption().useCanonicalCloudSource;
  const branchSourceResolved = authState.status !== DesktopAuthStatus.Loading;
  const branchLinkResolvable =
    branchSourceResolved && sessionsReadCloud === branchesReadCloud;
  usePublishDetailTitle(
    detailTitleKey("session", sessionId),
    sessionQuery.data?.name ?? sessionQuery.data?.externalSessionId ?? null,
    !sessionQuery.isLoading
  );
  const transcriptNeverExpected = useTranscriptNeverExpected(
    sessionQuery.data?.computeTarget.id ?? null
  );
  const onRenderCommit = useRenderCommitInstrumentation({
    view: RendererRenderView.SessionsDetail,
    itemCount: sessionQuery.data?.events.length ?? 0,
    causeInputs: { sessionId },
    resolveCause: resolveSessionsDetailCause,
  });
  const SessionDetailBody = AgentSessionShellView;
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <Profiler id="sessions_detail" onRender={onRenderCommit}>
        <SessionDetailBody
          artifactHrefPending={artifactHrefPending}
          backHref={backHref}
          buildArtifactHref={
            canBuildArtifactHref ? buildArtifactHref : undefined
          }
          buildTranscriptFileHref={buildTranscriptFileHref}
          errorKind={classifySessionDetailError(sessionQuery.error)}
          getBranchHref={branchLinkResolvable ? getBranchHref : undefined}
          getComponentHref={agentDetailHref}
          invocationAnchor={invocationAnchor}
          isError={sessionQuery.isError}
          isLoading={sessionQuery.isLoading}
          selectedThreadId={selectedThreadId}
          session={sessionQuery.data}
          transcriptFileKey={transcriptFileKey}
          transcriptNeverExpected={transcriptNeverExpected}
        />
      </Profiler>
    </div>
  );
}
