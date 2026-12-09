import { SessionDetailLoading } from "@repo/app/agents/components/detail/agent-session-detail-states";
import { SESSION_DETAIL_LOADING_LABEL } from "@repo/app/agents/lib/session-detail-slots";
import { BranchDetailLoading } from "@repo/app/branches/components/branch-detail-states";
import { BRANCH_DETAIL_LOADING_LABEL } from "@repo/app/branches/lib/branches-list-loading-labels";
import { DOCUMENT_ARTIFACT_ROUTE_CONFIG } from "@repo/app/documents/lib/document-artifact-route-config";
import { ArtifactDetailLoading } from "@repo/app/shared/components/artifact-detail-shell/artifact-detail-loading";
import { ARTIFACT_LOADING_TITLE } from "@repo/app/shared/components/artifact-detail-shell/artifact-tab";
import "@repo/app/shared/components/paged-list-loading.css";
import { Skeleton } from "@closedloop-ai/design-system/components/ui/skeleton";
import type { ReactNode } from "react";

export function PageFallback() {
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="page-fallback">
      <span className="sr-only" role="status">
        {PAGE_FALLBACK_LABEL}
      </span>
      <div
        aria-busy="true"
        className="flex min-h-0 flex-1 list-loading-shimmer flex-col"
      >
        <div aria-hidden="true" className="flex min-h-0 flex-1 flex-col" inert>
          <div className="flex h-12 shrink-0 items-center gap-3 border-b px-4">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-3 w-40" />
          </div>
          <div className="flex flex-col gap-4 p-4 sm:p-6">
            <Skeleton className="h-6 w-1/3" />
            <Skeleton className="h-3 w-2/3" />
            <Skeleton className="h-3 w-1/2" />
            <Skeleton className="h-40 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        </div>
      </div>
    </div>
  );
}

export const PAGE_FALLBACK_LABEL = "Loading...";

export function DocumentDetailRouteFallback() {
  return (
    <div
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden"
      data-testid="detail-route-fallback"
    >
      <ArtifactDetailLoading
        label={ARTIFACT_LOADING_TITLE}
        route={DOCUMENT_ARTIFACT_ROUTE_CONFIG}
      />
    </div>
  );
}

export function DetailRouteFallback({
  kind,
}: {
  kind: typeof DetailFallbackKind.Branch | typeof DetailFallbackKind.Session;
}) {
  return (
    <div
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden"
      data-testid="detail-route-fallback"
    >
      {kind === DetailFallbackKind.Session ? (
        <SessionDetailLoading />
      ) : (
        <BranchDetailLoading />
      )}
    </div>
  );
}

export function AgentDetailRouteFallback({ label }: { label: string }) {
  return (
    <div
      className="flex min-h-0 flex-1 flex-col overflow-auto"
      data-testid="detail-route-fallback"
    >
      <div className="flex-1 overflow-auto">
        <div
          aria-label={label}
          aria-live="polite"
          className="mx-auto flex w-full max-w-5xl flex-col px-6 pt-10 pb-6"
          role="status"
        >
          {}
          <Skeleton className="h-[70vh] min-h-80 w-full" />
        </div>
      </div>
    </div>
  );
}

export const DetailFallbackKind = {
  Agent: "agent",
  Branch: "branch",
  Session: "session",
} as const;
export type DetailFallbackKind =
  (typeof DetailFallbackKind)[keyof typeof DetailFallbackKind];

export const DETAIL_FALLBACK_LABELS = {
  agent: "Loading component",
  branch: BRANCH_DETAIL_LOADING_LABEL,
  session: SESSION_DETAIL_LOADING_LABEL,
} as const satisfies Record<DetailFallbackKind, string>;

export function detailFallbackFor(kind: DetailFallbackKind): ReactNode {
  if (kind === DetailFallbackKind.Agent) {
    return <AgentDetailRouteFallback label={DETAIL_FALLBACK_LABELS.agent} />;
  }
  return <DetailRouteFallback kind={kind} />;
}
