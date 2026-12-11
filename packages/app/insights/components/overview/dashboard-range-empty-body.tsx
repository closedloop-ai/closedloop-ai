import { SessionsEmptyState } from "@repo/app/agents/components/sessions/sessions-empty-state";
import type { ReactNode } from "react";

export function DashboardRangeEmptyBody({
  onShowAllTime,
}: Readonly<{ onShowAllTime: () => void }>): ReactNode {
  return (
    <div
      className="flex min-h-[360px] flex-1 flex-col justify-center rounded-xl border border-border/70 bg-card"
      data-testid="dashboard-range-empty"
    >
      <SessionsEmptyState
        onShowAllTime={onShowAllTime}
        signals={{ isUnavailable: false, hasActiveFilters: true }}
      />
    </div>
  );
}
