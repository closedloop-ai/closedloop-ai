"use client";

import {
  formatCost,
  formatTokenCount,
} from "@repo/app/shared/lib/format-utils";
import { Button } from "@repo/design-system/components/ui/button";
import { SegmentedBar } from "@repo/design-system/components/ui/primitives/segmented-bar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import { type ComponentProps, type ReactNode, useId } from "react";
import {
  emptyTotals,
  formatTotalCost,
  type ReportTotals,
  Treatment,
} from "./report-model";

export type ReportBreakdownRow = {
  id: string;
  label: ReactNode;
  totals: ReportTotals;
  description?: ReactNode;
  segments?: ComponentProps<typeof SegmentedBar>["segments"];
};

export function ReportBreakdown({
  rows,
  totalLabel = "Total",
  showTokens = true,
  treatmentUnavailable = false,
  maxCost,
  showTreatment = true,
}: {
  rows: ReportBreakdownRow[];
  totalLabel?: string;
  showTokens?: boolean;
  treatmentUnavailable?: boolean;
  maxCost?: number;
  showTreatment?: boolean;
}) {
  const labelId = useId();
  const totals = rows.reduce(
    (sum, row) => ({
      costCents: sum.costCents + row.totals.costCents,
      tokens: sum.tokens + row.totals.tokens,
      capitalizable: sum.capitalizable + row.totals.capitalizable,
      expense: sum.expense + row.totals.expense,
      review: sum.review + row.totals.review,
      pricedRows: sum.pricedRows + row.totals.pricedRows,
      unpricedRows: sum.unpricedRows + row.totals.unpricedRows,
    }),
    emptyTotals()
  );
  const largestCost =
    maxCost ??
    rows.reduce((max, row) => Math.max(max, row.totals.costCents), 0);
  return (
    <div className="min-w-0 space-y-3">
      <div className="divide-y divide-border">
        {rows.map((row, index) => {
          const details = [
            describeBreakdown(row.totals, showTokens, treatmentUnavailable),
            ...(row.segments ?? [])
              .filter((segment) => segment.value > 0)
              .map(
                (segment) =>
                  `${segment.label}: ${segment.formattedValue ?? formatCost(segment.value / 100)}`
              ),
          ].join("; ");
          return (
            <div
              className="grid min-w-0 items-center gap-3 py-3 md:grid-cols-3"
              key={row.id}
            >
              <div className="min-w-0 space-y-1">
                <div className="text-sm" id={`${labelId}-${index}-label`}>
                  {row.label}
                </div>
                {row.description ? (
                  <div className="text-muted-foreground text-xs">
                    {row.description}
                  </div>
                ) : null}
              </div>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    aria-labelledby={`${labelId}-${index}-label ${labelId}-${index}-details`}
                    className="h-auto w-full px-0 py-3 md:col-span-2"
                    variant="ghost"
                  >
                    <div aria-hidden className="w-full">
                      <SegmentedBar
                        segments={
                          row.segments ??
                          (treatmentUnavailable
                            ? [
                                {
                                  key: Treatment.Review,
                                  label: "Not reviewed",
                                  value: row.totals.costCents,
                                  formattedValue: formatTotalCost(row.totals),
                                  colorClassName: "bg-muted-foreground/50",
                                },
                              ]
                            : breakdownTreatments.map((treatment) => ({
                                key: treatment.key,
                                label: treatment.label,
                                value: row.totals[treatment.key],
                                formattedValue: formatCost(
                                  row.totals[treatment.key] / 100
                                ),
                                colorClassName: treatment.color,
                              })))
                        }
                        showLegend={false}
                        total={largestCost}
                      />
                    </div>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{details}</TooltipContent>
              </Tooltip>
              <span className="sr-only" id={`${labelId}-${index}-details`}>
                {details}
              </span>
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-3 border-t pt-4 text-sm tabular-nums">
        <span className="font-medium">{totalLabel}</span>
        {showTokens ? (
          <span>{formatTokenCount(totals.tokens)} tokens</span>
        ) : null}
        <span>{formatTotalCost(totals)} cost</span>
        {showTreatment && treatmentUnavailable ? (
          <span className="text-muted-foreground">
            Accounting treatment not reviewed
          </span>
        ) : null}
        {showTreatment && !treatmentUnavailable
          ? breakdownTreatments.map((treatment) => (
              <span key={treatment.key}>
                {treatment.label} {formatCost(totals[treatment.key] / 100)}
              </span>
            ))
          : null}
      </div>
    </div>
  );
}

const breakdownTreatments = [
  { key: Treatment.Capitalizable, label: "Capitalizable", color: "bg-chart-1" },
  { key: Treatment.Expense, label: "Expense", color: "bg-muted-foreground" },
  {
    key: Treatment.Review,
    label: "Needs review",
    color: "bg-muted-foreground/50",
  },
] as const;

function describeBreakdown(
  totals: ReportTotals,
  showTokens: boolean,
  treatmentUnavailable: boolean
): string {
  return [
    ...(showTokens ? [`${formatTokenCount(totals.tokens)} tokens`] : []),
    `${formatTotalCost(totals)} cost`,
    ...(treatmentUnavailable
      ? ["Accounting treatment not reviewed"]
      : breakdownTreatments.map(
          (treatment) =>
            `${treatment.label}: ${formatCost(totals[treatment.key] / 100)}`
        )),
  ].join("; ");
}
