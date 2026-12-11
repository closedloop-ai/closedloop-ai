"use client";

import { ArtifactTypeIcons } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-icons";
import { TIMELINE_UNAVAILABLE_VALUE } from "@repo/app/shared/components/sessions-timeline/pr-activity-timeline-evidence";
import { formatCostPrecise } from "@repo/app/shared/lib/format-utils";
import {
  type ArtifactCostRow,
  CostShareArtifactKind,
  type SessionCostBreakdown,
  SessionCostCoverage,
} from "@repo/app/shared/lib/session-cost/session-cost-shares";
import { Button } from "@repo/design-system/components/ui/button";
import { cn } from "@repo/design-system/lib/utils";
import { Link } from "@repo/navigation/link";
import type { LucideIcon } from "lucide-react";
import { useState } from "react";

export function SessionCostBreakdownList({
  breakdown,
  collapsedRowCount = DEFAULT_COLLAPSED_ROW_COUNT,
  showTotal = true,
}: Readonly<{
  breakdown: SessionCostBreakdown;
  collapsedRowCount?: number;
  showTotal?: boolean;
}>) {
  const [expanded, setExpanded] = useState(false);
  const overflow = Math.max(0, breakdown.rows.length - collapsedRowCount);
  const rows =
    expanded || overflow === 0
      ? breakdown.rows
      : breakdown.rows.slice(0, collapsedRowCount);
  const unavailable = breakdown.coverage === SessionCostCoverage.Unavailable;
  const marker = breakdown.coverage === SessionCostCoverage.Partial ? "*" : "";
  return (
    <div className="flex flex-col gap-1">
      <ul className="flex flex-col">
        {rows.map((row) => (
          <ArtifactCostListRow key={row.recipientKey} row={row} />
        ))}
        {overflow > 0 ? (
          <li className="flex">
            <Button
              className="h-7 px-2 text-muted-foreground"
              onClick={() => setExpanded((open) => !open)}
              size="sm"
              variant="ghost"
            >
              {expanded ? SHOW_LESS_LABEL : `+${overflow.toLocaleString()}`}
            </Button>
          </li>
        ) : null}
        <li className="flex items-center gap-2 px-2 py-1.5">
          <span className="min-w-0 flex-1 text-muted-foreground">
            {UNATTRIBUTED_LABEL}
          </span>
          <CostFigure
            percentOfTotal={percentOf(breakdown, breakdown.unattributedUsd)}
            value={unavailable ? null : breakdown.unattributedUsd}
          />
        </li>
      </ul>
      {showTotal ? (
        <div className="flex items-center gap-2 border-border border-t px-2 pt-2 font-medium">
          <span className="min-w-0 flex-1">{ESTIMATED_SESSION_COST_LABEL}</span>
          <span className="tabular-nums">
            {unavailable
              ? TIMELINE_UNAVAILABLE_VALUE
              : `${formatCostPrecise(breakdown.totalUsd)}${marker}`}
          </span>
        </div>
      ) : null}
    </div>
  );
}

function ArtifactCostListRow({ row }: Readonly<{ row: ArtifactCostRow }>) {
  const Icon = ARTIFACT_KIND_ICON[row.kind];
  return (
    <li
      aria-current={row.isCurrent ? "true" : undefined}
      className={cn(
        "flex items-center gap-2 rounded-md px-2 py-1.5",
        row.isCurrent && "bg-accent font-medium"
      )}
    >
      <Icon
        aria-hidden="true"
        className="size-3.5 shrink-0 text-muted-foreground"
      />
      <span
        className="min-w-0 flex-1 truncate"
        title={row.title ? `${row.label} ${row.title}` : row.label}
      >
        {row.href ? (
          <Link className="hover:underline" href={row.href}>
            {row.label}
          </Link>
        ) : (
          row.label
        )}
        {row.title ? (
          <span className="text-muted-foreground"> {row.title}</span>
        ) : null}
      </span>
      <CostFigure percentOfTotal={row.percentOfTotal} value={row.amountUsd} />
    </li>
  );
}

function CostFigure({
  percentOfTotal,
  value,
}: Readonly<{ percentOfTotal: number | null; value: number | null }>) {
  return (
    <span className="flex shrink-0 items-center gap-2">
      <span
        aria-hidden="true"
        className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-muted sm:block"
      >
        {percentOfTotal === null ? null : (
          <span
            className="block h-full rounded-full"
            style={{
              background: "var(--primary)",
              width: `${Math.min(100, percentOfTotal)}%`,
            }}
          />
        )}
      </span>
      <span className="w-10 text-right text-muted-foreground text-xs tabular-nums">
        {percentOfTotal === null ? "" : formatPercent(percentOfTotal)}
      </span>
      <span className="w-20 text-right tabular-nums">
        {value === null ? "—" : formatCostPrecise(value)}
      </span>
    </span>
  );
}

function percentOf(
  breakdown: SessionCostBreakdown,
  amountUsd: number
): number | null {
  return breakdown.totalUsd > 0 ? (amountUsd / breakdown.totalUsd) * 100 : null;
}

const DEFAULT_COLLAPSED_ROW_COUNT = 6;

function formatPercent(percent: number): string {
  return percent > 0 && percent < 1
    ? `${percent.toFixed(1)}%`
    : `${Math.round(percent)}%`;
}

const SHOW_LESS_LABEL = "Show less";

export const UNATTRIBUTED_LABEL = "Unattributed";
export const ESTIMATED_SESSION_COST_LABEL = "Estimated session cost";

const ARTIFACT_KIND_ICON: Record<CostShareArtifactKind, LucideIcon> = {
  [CostShareArtifactKind.Branch]: ArtifactTypeIcons.Branch,
  [CostShareArtifactKind.Issue]: ArtifactTypeIcons.Issue,
  [CostShareArtifactKind.Document]: ArtifactTypeIcons.Document,
};
