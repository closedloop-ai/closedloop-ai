import {
  hashKey,
  type QueryFilters,
  type QueryKey,
} from "@tanstack/react-query";
import type { AgentSessionQueryFilters } from "../data-source/agent-sessions-data-source";

export const agentSessionKeys = {
  all: ["agent-sessions"] as const,
  usages: () => [...agentSessionKeys.all, "usage"] as const,
  usage: (scope: string, filters: Record<string, unknown>) =>
    [...agentSessionKeys.usages(), scope, filters] as const,
  analyticsRoot: () => [...agentSessionKeys.all, "analytics"] as const,
  analytics: (scope: string, filters: Record<string, unknown>) =>
    [...agentSessionKeys.analyticsRoot(), scope, filters] as const,
  lists: () => [...agentSessionKeys.all, "list"] as const,
  list: (scope: string, filters: Record<string, unknown>) =>
    [...agentSessionKeys.lists(), scope, filters] as const,

  pageDataRoot: () => [...agentSessionKeys.all, "page-data"] as const,
  pageData: (scope: string, filters: Record<string, unknown>) =>
    [...agentSessionKeys.pageDataRoot(), scope, filters] as const,
  details: () => [...agentSessionKeys.all, "detail"] as const,
  detail: (scope: string, id: string) =>
    [...agentSessionKeys.details(), scope, id] as const,

  // started from. The live bridge REOPENS an exhausted walk under this prefix
  // when that session changes: a tail append that leaves the prefix (and so the
  // first cursor) unchanged re-keys nothing, and a walk already at exhaustion
  // would otherwise keep reporting "no more" over rows it never saw.
  eventsPagesOf: (scope: string, id: string) =>
    [...agentSessionKeys.detail(scope, id), "events"] as const,

  invocationTree: (scope: string, id: string) =>
    [...agentSessionKeys.detail(scope, id), "invocation-tree"] as const,

  collaborators: (scope: string, id: string) =>
    [...agentSessionKeys.detail(scope, id), "collaborators"] as const,

  activity: (scope: string, id: string) =>
    [...agentSessionKeys.detail(scope, id), "activity"] as const,

  eventsPages: (scope: string, id: string, firstCursor: string) =>
    [...agentSessionKeys.eventsPagesOf(scope, id), firstCursor] as const,

  transcripts: () => [...agentSessionKeys.all, "transcript"] as const,

  transcriptAccess: (id: string, fileKey: string) =>
    [...agentSessionKeys.transcripts(), "access", id, fileKey] as const,
  transcriptFile: (id: string, fileKey: string, rawSha256: string) =>
    [
      ...agentSessionKeys.transcripts(),
      "file",
      id,
      fileKey,
      rawSha256,
    ] as const,
};

export function agentSessionDetailRowFilter(id: string): QueryFilters {
  const detailsPrefix = agentSessionKeys.details();
  return {
    queryKey: detailsPrefix,
    predicate: (query) =>
      query.queryKey.length === detailsPrefix.length + 2 &&
      query.queryKey.at(-1) === id,
  };
}

export const SESSIONS_OUTSIDE_WINDOW_PROBE_FILTERS: AgentSessionQueryFilters = {
  countOnly: true,
  limit: 1,
};

export function isSessionsOutsideWindowProbeKey(queryKey: QueryKey): boolean {
  const scope = queryKey[2];
  return (
    typeof scope === "string" &&
    hashKey(queryKey) ===
      hashKey(
        agentSessionKeys.list(scope, SESSIONS_OUTSIDE_WINDOW_PROBE_FILTERS)
      )
  );
}
