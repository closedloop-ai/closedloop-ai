import type { ArtifactDetailTab } from "./artifact-detail-tab.ts";
import {
  DOCUMENT_ROUTE_PREFIX,
  getRoutePrefixForType,
  LEGACY_TYPE_ROUTE_PREFIXES,
  TYPE_ROUTE_PREFIX,
} from "./document";

export const NotificationEntityKind = {
  Artifact: "artifact",
  Project: "project",
  Session: "session",
  Branch: "branch",
} as const;
export type NotificationEntityKind =
  (typeof NotificationEntityKind)[keyof typeof NotificationEntityKind];

export const BranchDetailTabParam = {
  BranchDetails: "branch-details",
  SessionsTimeline: "sessions-timeline",
} as const;
export type BranchDetailTabParam =
  (typeof BranchDetailTabParam)[keyof typeof BranchDetailTabParam];

export const BRANCH_DETAIL_TAB_PARAM = "tab";

export type NotificationEntityRouteParams =
  | {
      kind: typeof NotificationEntityKind.Artifact;
      slug: string;
      subtype: string;
    }
  | {
      kind: typeof NotificationEntityKind.Project;
      teamId: string;
      projectId: string;
    }
  | {
      kind: typeof NotificationEntityKind.Session;
      sessionId: string;
    }
  | {
      kind: typeof NotificationEntityKind.Branch;
      branchId: string;
      tab?: ArtifactDetailTab | BranchDetailTabParam;
    };

export function getNotificationEntityPath(
  params: NotificationEntityRouteParams
): string {
  switch (params.kind) {
    case NotificationEntityKind.Artifact: {
      const prefix =
        getRoutePrefixForType(params.subtype) ?? DOCUMENT_ROUTE_PREFIX;
      return `/${prefix}/${params.slug}`;
    }
    case NotificationEntityKind.Project:
      return `/teams/${params.teamId}/projects/${params.projectId}`;
    case NotificationEntityKind.Session:
      return `/sessions/${params.sessionId}`;
    case NotificationEntityKind.Branch: {
      const base = `/branches/${params.branchId}`;
      return params.tab
        ? `${base}?${BRANCH_DETAIL_TAB_PARAM}=${params.tab}`
        : base;
    }
    default: {
      const exhaustive: never = params;
      throw new Error(
        `Unhandled notification entity kind: ${JSON.stringify(exhaustive)}`
      );
    }
  }
}

export const ARTIFACT_ROUTE_PREFIXES: readonly string[] = [
  ...new Set([
    ...Object.values(TYPE_ROUTE_PREFIX),
    ...Object.values(LEGACY_TYPE_ROUTE_PREFIXES).flat(),
    DOCUMENT_ROUTE_PREFIX,
  ]),
];

export function isArtifactRoutePrefix(prefix: string): boolean {
  return ARTIFACT_ROUTE_PREFIXES.includes(prefix);
}
