"use client";

import {
  DetailEmptyState,
  DetailLoadingSkeleton,
  DetailStateShell,
} from "@repo/app/shared/components/detail-state-shell";

const STATE_SHELL_CLASS =
  "mx-auto flex w-full max-w-5xl flex-col px-6 pt-10 pb-6";

const AGENT_PAGE_HEADING = "Agent";

export function AgentDetailLoading() {
  return (
    <div className="flex-1 overflow-auto">
      <DetailStateShell
        className={STATE_SHELL_CLASS}
        heading={AGENT_PAGE_HEADING}
      >
        <DetailLoadingSkeleton
          className="h-[70vh] min-h-80"
          label="Loading component details…"
        />
      </DetailStateShell>
    </div>
  );
}

export function AgentDetailNotFound({ backHref }: { backHref: string }) {
  return (
    <div className="flex-1 overflow-auto">
      <DetailStateShell
        className={STATE_SHELL_CLASS}
        heading={AGENT_PAGE_HEADING}
      >
        <DetailEmptyState
          backHref={backHref}
          backLabel="Back to Agents"
          description="This component doesn't exist. It may have been removed, or it hasn't synced yet."
          title="Component not found"
        />
      </DetailStateShell>
    </div>
  );
}

export function AgentDetailUnavailable({ backHref }: { backHref: string }) {
  return (
    <div className="flex-1 overflow-auto">
      <DetailStateShell
        className={STATE_SHELL_CLASS}
        heading={AGENT_PAGE_HEADING}
      >
        <DetailEmptyState
          backHref={backHref}
          backLabel="Back to Agents"
          description="This component couldn't be loaded right now. It still exists — refresh to try again."
          title="Component unavailable"
        />
      </DetailStateShell>
    </div>
  );
}
