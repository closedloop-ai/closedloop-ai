import { Button } from "@repo/design-system/components/ui/button";
import { RefreshCwIcon } from "lucide-react";
import type { ReactNode } from "react";
import { DashboardRowState } from "./dashboard-row-sections";
import { DashboardRowSkeleton } from "./dashboard-skeletons";
import { DASHBOARD_ROW_LABELS, type DashboardRow } from "./dashboard-tiles";

export function DashboardRowSlot({
  row,
  state,
  onRetry,
  retrying,
  children,
}: {
  row: DashboardRow;
  state: DashboardRowState;
  onRetry: () => void;
  retrying: boolean;
  children: ReactNode;
}) {
  if (state === DashboardRowState.Failed) {
    return (
      <DashboardRowDegraded onRetry={onRetry} retrying={retrying} row={row} />
    );
  }
  if (state === DashboardRowState.Loading) {
    return <DashboardRowSkeleton row={row} />;
  }
  return children;
}

function DashboardRowDegraded({
  onRetry,
  retrying,
  row,
}: {
  onRetry: () => void;
  retrying: boolean;
  row: DashboardRow;
}) {
  return (
    <div className="flex min-h-[112px] flex-col items-center justify-center gap-3 rounded-xl border border-border/70 border-dashed bg-card p-6">
      <p
        aria-live="polite"
        className="text-center text-[var(--muted-foreground)] text-sm"
        role="status"
      >
        {DASHBOARD_ROW_LABELS[row.tour]} is temporarily unavailable.
      </p>
      <Button
        aria-label={`${retrying ? "Retrying" : "Retry"} ${DASHBOARD_ROW_LABELS[row.tour]}`}
        disabled={retrying}
        onClick={onRetry}
        size="sm"
        type="button"
        variant="outline"
      >
        <RefreshCwIcon aria-hidden="true" className="size-3.5" />
        {retrying ? "Retrying…" : "Retry"}
      </Button>
    </div>
  );
}
