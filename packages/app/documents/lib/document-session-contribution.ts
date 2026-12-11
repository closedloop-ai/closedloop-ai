import type { DocumentSessionsResponse } from "@repo/api/src/types/document-sessions";
import type { TimelineSessionGroupBy } from "../../shared/lib/sessions-timeline/timeline-model";
import { resolveTimelineSessionCostSubtotal } from "../../shared/lib/sessions-timeline/timeline-session-cost";

export const DocumentSessionGroup = {
  Contributing: "contributing",
  Related: "related",
} as const;
export type DocumentSessionGroup =
  (typeof DocumentSessionGroup)[keyof typeof DocumentSessionGroup];

export const DOCUMENT_SESSION_GROUP_LABELS: Record<
  DocumentSessionGroup,
  string
> = {
  [DocumentSessionGroup.Contributing]: "Contributing sessions",
  [DocumentSessionGroup.Related]: "Related sessions",
};

export const DOCUMENT_SESSION_GROUP_COLORS: Record<
  DocumentSessionGroup,
  string
> = {
  [DocumentSessionGroup.Contributing]: "var(--bq-session-contributing)",
  [DocumentSessionGroup.Related]: "var(--bq-session-related)",
};

export const DocumentSessionFilter = {
  All: "all",
  ...DocumentSessionGroup,
} as const;
export type DocumentSessionFilter =
  (typeof DocumentSessionFilter)[keyof typeof DocumentSessionFilter];

export function documentSessionGroupOf(
  sessionId: string,
  contributing: ReadonlySet<string>
): DocumentSessionGroup {
  return contributing.has(sessionId)
    ? DocumentSessionGroup.Contributing
    : DocumentSessionGroup.Related;
}

export function documentSessionGroupCounts(
  data: DocumentSessionsResponse,
  contributingSessionIds: readonly string[]
): Record<DocumentSessionFilter, number> {
  const contributing = new Set(contributingSessionIds);
  const sessionIds = new Set([
    ...data.trace.sessions.map((session) => session.identity.artifactId),
    ...data.detail.sessions.map((session) => session.sessionId),
  ]);
  let contributingCount = 0;
  for (const sessionId of sessionIds) {
    if (
      documentSessionGroupOf(sessionId, contributing) ===
      DocumentSessionGroup.Contributing
    ) {
      contributingCount += 1;
    }
  }
  return {
    [DocumentSessionFilter.All]: sessionIds.size,
    [DocumentSessionFilter.Contributing]: contributingCount,
    [DocumentSessionFilter.Related]: sessionIds.size - contributingCount,
  };
}

export function documentSessionGroupBy(
  contributingSessionIds: readonly string[]
): TimelineSessionGroupBy {
  const contributing = new Set(contributingSessionIds);
  return {
    label: "Contribution",
    groupFor: (sessionId) => {
      const group = documentSessionGroupOf(sessionId, contributing);
      return {
        key: group,
        label: DOCUMENT_SESSION_GROUP_LABELS[group],
        color: DOCUMENT_SESSION_GROUP_COLORS[group],
        sortRank: group === DocumentSessionGroup.Contributing ? 0 : 1,
      };
    },
  };
}

export function documentSessionsForFilter(
  data: DocumentSessionsResponse,
  contributingSessionIds: readonly string[],
  filter: DocumentSessionFilter
): DocumentSessionsResponse {
  if (filter === DocumentSessionFilter.All) {
    return data;
  }
  const contributing = new Set(contributingSessionIds);
  const inView = (sessionId: string) =>
    documentSessionGroupOf(sessionId, contributing) === filter;
  const sessions = data.detail.sessions.filter((session) =>
    inView(session.sessionId)
  );
  const traceSessions = data.trace.sessions.filter((session) =>
    inView(session.identity.artifactId)
  );
  return {
    ...data,
    detail: {
      ...data.detail,
      attributedCostUsd:
        data.detail.attributedCostUsd === null
          ? null
          : resolveTimelineSessionCostSubtotal(
              data.detail,
              sessions,
              data.detail.sessions
            ),
      sessions,
      mergedTrace: data.detail.mergedTrace.filter((item) =>
        inView(item.sessionId)
      ),
    },
    trace: {
      ...data.trace,
      items: data.trace.items.filter((item) => inView(item.sessionId)),
      overviewItems: data.trace.overviewItems?.filter((item) =>
        inView(item.sessionId)
      ),
      sessions: traceSessions,
      qualifyingSessionCount:
        data.trace.qualifyingSessionCount === null
          ? null
          : traceSessions.length,
    },
  };
}
