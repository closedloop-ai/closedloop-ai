"use client";

import { formatCostPrecise } from "@repo/app/shared/lib/format-utils";
import {
  aggregateSessionCostShares,
  type CostShareArtifact,
  type SessionCostAllocation,
  singleSessionCostBreakdown,
} from "@repo/app/shared/lib/session-cost/session-cost-shares";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/design-system/components/ui/popover";
import { cn } from "@repo/design-system/lib/utils";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  ESTIMATED_SESSION_COST_LABEL,
  SessionCostBreakdownList,
} from "./session-cost-breakdown";

export type SessionCostSummaryBreakdown = {
  current: CostShareArtifact;
  allocations: readonly SessionCostAllocation[];
};

export function SessionCostSummary({
  attributedValue,
  breakdown,
  describedBy,
  disclosure,
  duration,
  estimatedValue,
  sessionCountLabel,
}: Readonly<{
  attributedValue: string;
  breakdown?: SessionCostSummaryBreakdown;
  describedBy?: string;
  disclosure?: string;
  duration?: ReactNode;
  estimatedValue?: string;
  sessionCountLabel: string;
}>) {
  const figure = (
    <span className="flex min-w-48 flex-col items-stretch gap-1.5 text-right">
      <span className="text-muted-foreground text-xs">
        {estimatedValue === undefined
          ? ESTIMATED_SESSION_COST_LABEL
          : ATTRIBUTED_SESSION_COST_LABEL}
      </span>
      <span className="flex items-center justify-end gap-1">
        <b
          aria-describedby={describedBy}
          className="font-semibold text-[length:var(--text-2xl,1.5rem)] tabular-nums leading-none"
        >
          {attributedValue}
        </b>
        {breakdown ? (
          <ChevronDownIcon
            aria-hidden="true"
            className="size-4 text-muted-foreground"
          />
        ) : null}
      </span>
      {estimatedValue === undefined ? null : (
        <span className="flex items-baseline justify-between gap-4 border-border border-t pt-1.5 text-xs">
          <span className="text-muted-foreground">
            {ESTIMATED_SESSION_COST_LABEL}
          </span>
          <span className="font-medium text-foreground tabular-nums">
            {estimatedValue}
          </span>
        </span>
      )}
      <span className="bq-cost-meta text-muted-foreground text-xs tabular-nums">
        {sessionCountLabel}
        {duration ? <> · {duration}</> : null}
      </span>
      {disclosure ? (
        <span className="max-w-64 self-end text-muted-foreground text-xs">
          {disclosure}
        </span>
      ) : null}
    </span>
  );
  if (!breakdown) {
    return <div className="bq-cost-summary">{figure}</div>;
  }
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          className="bq-cost-summary rounded-md px-2 py-1 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
          type="button"
        >
          {figure}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="max-h-[min(36rem,70vh)] w-[min(36rem,90vw)] overflow-y-auto p-3 text-[length:var(--text-sm,0.8125rem)]"
      >
        <SessionCostBreakdownPanel breakdown={breakdown} />
      </PopoverContent>
    </Popover>
  );
}

export function SessionCostBreakdownPanel({
  breakdown,
}: Readonly<{ breakdown: SessionCostSummaryBreakdown }>) {
  const [openSessionId, setOpenSessionId] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-4">
      <SessionCostBreakdownList
        breakdown={aggregateSessionCostShares(
          breakdown.allocations,
          breakdown.current
        )}
      />
      <section className="flex flex-col gap-1">
        <h3 className="px-2 font-medium text-muted-foreground text-xs">
          {SESSIONS_HEADING}
        </h3>
        <ul className="flex flex-col">
          {breakdown.allocations.map((allocation) => {
            const open = openSessionId === allocation.sessionId;
            return (
              <li key={allocation.sessionId}>
                <button
                  aria-expanded={open}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent",
                    open && "bg-accent"
                  )}
                  onClick={() =>
                    setOpenSessionId(open ? null : allocation.sessionId)
                  }
                  type="button"
                >
                  <ChevronRightIcon
                    aria-hidden="true"
                    className={cn(
                      "size-3.5 shrink-0 text-muted-foreground transition-transform",
                      open && "rotate-90"
                    )}
                  />
                  <span className="min-w-0 flex-1 truncate">
                    {allocation.sessionLabel}
                    <span className="text-muted-foreground">
                      {" "}
                      {allocation.sessionName}
                    </span>
                  </span>
                  <span className="w-20 shrink-0 text-right tabular-nums">
                    {allocation.totalUsd === null
                      ? "—"
                      : formatCostPrecise(allocation.totalUsd)}
                  </span>
                </button>
                {open ? (
                  <div className="my-1 ml-4 border-border border-l pl-2">
                    <SessionCostBreakdownList
                      breakdown={singleSessionCostBreakdown(
                        allocation,
                        breakdown.current
                      )}
                      showTotal={false}
                    />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

export const ATTRIBUTED_SESSION_COST_LABEL = "Attributed session cost";
const SESSIONS_HEADING = "Sessions";
