"use client";

import type { SessionLinkedArtifact } from "@repo/api/src/types/agent-session";
import { OnboardingAnalyticsPageName } from "@repo/api/src/types/onboarding-analytics";
import { classifySessionDetailError } from "@repo/app/agents/components/detail/agent-session-detail-states";
import { AgentSessionShellView } from "@repo/app/agents/components/detail/agent-session-shell-view";
import { SessionCommentsPaneToggle } from "@repo/app/agents/components/detail/session-comments-pane-toggle";
import { useAgentSessionDetail } from "@repo/app/agents/hooks/use-agent-sessions";
import {
  readTranscriptFileKey,
  readTranscriptInvocationAnchor,
  withTranscriptFileParam,
} from "@repo/app/agents/lib/session-transcript-href";
import {
  getDocumentTypeRoute,
  withOrgSlug,
} from "@repo/app/documents/lib/document-navigation";
import { useFeatureFlagEnabled } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { useDocumentTitle } from "@repo/app/shared/hooks/use-document-title";
import { readArtifactCommentThreadId } from "@repo/app/shared/lib/artifact-comment-href";
import { SESSIONS_BRANCHES_TAB_TITLES_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import {
  NAV_FROM_PARAM,
  NavReferrerSurface,
  resolveNavReferrerSurface,
  withNavReferrer,
} from "@repo/app/shared/lib/nav-referrer";
import { usePageViewedEvent } from "@repo/app/shared/observability/use-page-viewed-event";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { useCallback } from "react";
import { Header } from "@/app/(authenticated)/components/header";
import { useOrgSlug } from "@/hooks/use-org-slug";

export function SessionDetailContent({
  sessionId,
  embedded = false,
}: {
  sessionId: string;
  embedded?: boolean;
}) {
  const orgSlug = useOrgSlug();
  const detailQuery = useAgentSessionDetail(sessionId);
  usePageViewedEvent(OnboardingAnalyticsPageName.SessionDetail, {
    ready: detailQuery.isSuccess,
  });
  const session = detailQuery.data;
  const sessionsHref = `/${orgSlug}/sessions`;
  const searchParams = useSearchParamsValue();
  const fromInbox =
    resolveNavReferrerSurface(searchParams.get(NAV_FROM_PARAM)) ===
    NavReferrerSurface.Inbox;
  const transcriptFileKey = readTranscriptFileKey(searchParams);
  const invocationAnchor = readTranscriptInvocationAnchor(searchParams);
  const selectedThreadId = readArtifactCommentThreadId(searchParams);
  const buildTranscriptFileHref = useCallback(
    (fileKey: string) =>
      withTranscriptFileParam(`/${orgSlug}/sessions/${sessionId}`, fileKey),
    [orgSlug, sessionId]
  );
  const buildArtifactHref = useCallback(
    (artifact: SessionLinkedArtifact) =>
      withOrgSlug(
        orgSlug,
        getDocumentTypeRoute(artifact.documentType, artifact.slug)
      ),
    [orgSlug]
  );
  const getBranchHref = useCallback(
    (branchArtifactId: string) =>
      withNavReferrer(
        `/${orgSlug}/branches/${branchArtifactId}`,
        NavReferrerSurface.Session
      ),
    [orgSlug]
  );
  const getComponentHref = useCallback(
    (componentSlug: string) =>
      `/${orgSlug}/agents/${encodeURIComponent(componentSlug)}`,
    [orgSlug]
  );
  const sessionTitle = session?.name ?? session?.externalSessionId ?? "Session";
  const tabTitlesEnabled = useFeatureFlagEnabled(
    SESSIONS_BRANCHES_TAB_TITLES_FEATURE_FLAG_KEY
  );
  useDocumentTitle(tabTitlesEnabled && !embedded ? sessionTitle : null);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {embedded ? null : (
        <Header
          breadcrumbs={[
            fromInbox
              ? { label: "Inbox", href: `/${orgSlug}/inbox` }
              : { label: "Sessions", href: sessionsHref },
            { label: sessionTitle },
          ]}
          suppressPageHeading
        >
          {<SessionCommentsPaneToggle />}
        </Header>
      )}
      <AgentSessionShellView
        backHref={sessionsHref}
        buildArtifactHref={buildArtifactHref}
        buildTranscriptFileHref={buildTranscriptFileHref}
        errorKind={classifySessionDetailError(detailQuery.error)}
        getBranchHref={getBranchHref}
        getComponentHref={getComponentHref}
        invocationAnchor={invocationAnchor}
        isError={detailQuery.isError}
        isLoading={detailQuery.isLoading}
        selectedThreadId={selectedThreadId}
        session={session}
        transcriptFileKey={transcriptFileKey}
      />
    </div>
  );
}
