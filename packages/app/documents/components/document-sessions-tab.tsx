"use client";

import type { DocumentDetail } from "@repo/api/src/types/document";
import type { DocumentSessionsResponse } from "@repo/api/src/types/document-sessions";
import type { SessionCostSummaryBreakdown } from "@repo/app/shared/components/session-cost/session-cost-summary";
import type { TimelineCostSummary } from "@repo/app/shared/components/sessions-timeline/pr-activity-timeline-helpers";
import { SessionsTimelinePanel } from "@repo/app/shared/components/sessions-timeline/timeline-panel";
import { getSessionRoute } from "@repo/app/shared/lib/artifact-detail-routes";
import {
  Alert,
  AlertDescription,
} from "@repo/design-system/components/ui/alert";
import { Button } from "@repo/design-system/components/ui/button";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { ListTreeIcon, RefreshCwIcon } from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";
import { useDocumentSessions } from "../hooks/use-document-sessions";
import {
  DocumentSessionFilter,
  documentSessionGroupBy,
  documentSessionGroupCounts,
  documentSessionsForFilter,
} from "../lib/document-session-contribution";
import {
  RELATED_SESSIONS_EMPTY_MESSAGE,
  RELATED_SESSIONS_ERROR_MESSAGE,
  RELATED_SESSIONS_LOADING_MESSAGE,
} from "../lib/related-sessions-labels";
import type { DocumentSessionsTimelineComments } from "./comments/use-document-sessions-comments";
import { DocumentSessionGroupFilter } from "./document-session-group-filter";

export function DocumentSessionsTab({
  document,
  timelineComments,
}: Readonly<{
  document: DocumentDetail;
  timelineComments?: DocumentSessionsTimelineComments;
}>) {
  const query = useDocumentSessions(document.id);
  const orgPath = useOrgPath();
  const getSessionHref = useCallback(
    (sessionId: string) => orgPath(getSessionRoute(sessionId)),
    [orgPath]
  );
  return (
    <DocumentSessionsPanel
      data={query.data}
      getSessionHref={getSessionHref}
      isError={query.isError}
      isLoading={query.isLoading}
      key={document.id}
      onRetry={() => query.refetch()}
      timelineComments={timelineComments}
    />
  );
}

export function DocumentSessionsPanel({
  costBreakdown,
  data,
  getSessionHref,
  isError,
  isLoading,
  onRetry,
  timelineComments,
}: Readonly<{
  costBreakdown?: SessionCostSummaryBreakdown;
  data?: DocumentSessionsResponse;
  getSessionHref?: (sessionId: string) => string;
  isError: boolean;
  isLoading: boolean;
  onRetry: () => void;
  timelineComments?: DocumentSessionsTimelineComments;
}>) {
  const scrollElementRef = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useState<DocumentSessionFilter>(
    DocumentSessionFilter.All
  );
  const contributingSessionIds = data?.contributingSessionIds;
  const sessionGroupBy = useMemo(
    () =>
      contributingSessionIds === undefined
        ? undefined
        : documentSessionGroupBy(contributingSessionIds),
    [contributingSessionIds]
  );
  const view = useMemo(
    () =>
      data === undefined || contributingSessionIds === undefined
        ? null
        : documentSessionsView(
            data,
            contributingSessionIds,
            filter,
            costBreakdown
          ),
    [contributingSessionIds, costBreakdown, data, filter]
  );
  if (isError) {
    return (
      <div className="flex flex-1 items-center justify-center p-8">
        <Alert className="max-w-md" variant="error">
          <AlertDescription>
            {RELATED_SESSIONS_ERROR_MESSAGE}
            <Button
              className="mt-2"
              onClick={onRetry}
              size="sm"
              variant="outline"
            >
              <RefreshCwIcon aria-hidden="true" />
              Retry
            </Button>
          </AlertDescription>
        </Alert>
      </div>
    );
  }
  if (!data) {
    return (
      <Skeleton
        aria-label={RELATED_SESSIONS_LOADING_MESSAGE}
        className="m-6 h-96"
        role="status"
      />
    );
  }
  if (data.trace.qualifyingSessionCount === 0) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <EmptyState
          icon={ListTreeIcon}
          size="compact"
          title={RELATED_SESSIONS_EMPTY_MESSAGE}
        />
      </div>
    );
  }
  if (contributingSessionIds === undefined) {
    return (
      <SessionsTimelinePanel
        {...timelineComments}
        detail={data.detail}
        getSessionHref={getSessionHref}
        scrollElementRef={scrollElementRef}
        showBranchContext={false}
        state={isLoading ? "loading" : "ready"}
        trace={{ data: data.trace, isLoading }}
      />
    );
  }
  if (view === null) {
    return null;
  }
  const { costSummary, counts, shown, shownFilter } = view;
  if (filter !== DocumentSessionFilter.All && counts[filter] === 0) {
    setFilter(DocumentSessionFilter.All);
  }
  return (
    <SessionsTimelinePanel
      {...timelineComments}
      costSummary={costSummary}
      detail={shown.detail}
      getSessionHref={getSessionHref}
      headerControls={
        <DocumentSessionGroupFilter
          counts={counts}
          onValueChange={setFilter}
          value={shownFilter}
        />
      }
      scrollElementRef={scrollElementRef}
      sessionGroupBy={sessionGroupBy}
      showBranchContext={false}
      state={isLoading ? "loading" : "ready"}
      trace={{ data: shown.trace, isLoading }}
    />
  );
}

function documentSessionsView(
  data: DocumentSessionsResponse,
  contributingSessionIds: readonly string[],
  filter: DocumentSessionFilter,
  costBreakdown: SessionCostSummaryBreakdown | undefined
) {
  const counts = documentSessionGroupCounts(data, contributingSessionIds);
  const shownFilter = counts[filter] === 0 ? DocumentSessionFilter.All : filter;
  const shown = documentSessionsForFilter(
    data,
    contributingSessionIds,
    shownFilter
  );
  const shownSessionIds = new Set(
    shown.detail.sessions.map((session) => session.sessionId)
  );
  const costSummary: TimelineCostSummary = {
    attributed: data.attributionContractVersion !== undefined,
    breakdown: costBreakdown && {
      ...costBreakdown,
      allocations: costBreakdown.allocations.filter((allocation) =>
        shownSessionIds.has(allocation.sessionId)
      ),
    },
  };
  return { costSummary, counts, shown, shownFilter };
}
