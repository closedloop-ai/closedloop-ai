"use client";

import type { ModelRightSizingRow } from "@repo/api/src/types/session-analytics";
import {
  MODEL_VERDICT_LABELS,
  ModelVerdict,
} from "@repo/api/src/types/session-analytics";
import { TOTAL_ESTIMATED_COST_LABEL } from "@repo/api/src/types/total-estimated-cost-copy";
import { Section } from "@repo/design-system/components/ui/layout/section";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@repo/design-system/components/ui/table";
import { ToneLabel } from "@repo/design-system/components/ui/tone-label";
import {
  formatCompact,
  formatCount,
  formatPercent,
  formatUsdExact,
  NO_VALUE,
} from "@/lib/analytics/format";
import { renderTableSkeletonRows } from "@/lib/analytics/table-skeleton-rows";
import { UnavailableValue } from "@/lib/analytics/unavailable";
import { WidgetState } from "./widget-state";

const SKELETON_ROW_COUNT = 5;
const MODEL_COLUMN_COUNT = 6;
const NUMERIC_CELL_CLASS = "text-right tabular-nums";

const UNAVAILABLE_REASON =
  "The per-model read did not return for this range, so no model can be graded.";

const VERDICT_VARIANT: Record<
  ModelVerdict,
  "error" | "muted" | "success" | "warning"
> = {
  [ModelVerdict.Overpowered]: "warning",
  [ModelVerdict.RightSized]: "success",
  [ModelVerdict.Underpowered]: "error",
  [ModelVerdict.Ungraded]: "muted",
};

export function ModelRightSizing({
  state,
  models,
  minGradedSessions,
}: {
  readonly state: WidgetState;
  readonly models: readonly ModelRightSizingRow[] | undefined;
  readonly minGradedSessions: number | undefined;
}) {
  const estimatedCostLabel = TOTAL_ESTIMATED_COST_LABEL;
  const ready = state === WidgetState.Ready && models !== undefined;
  return (
    <Section
      description={describeGrading(minGradedSessions)}
      title="Model right-sizing"
    >
      {ready || state === WidgetState.Loading ? (
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Model</TableHead>
              <TableHead className={NUMERIC_CELL_CLASS}>
                {estimatedCostLabel}
              </TableHead>
              <TableHead className={NUMERIC_CELL_CLASS}>
                Ended with error
              </TableHead>
              <TableHead className={NUMERIC_CELL_CLASS}>Sessions</TableHead>
              <TableHead className={NUMERIC_CELL_CLASS}>
                Median job size (tokens)
              </TableHead>
              <TableHead>Verdict</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {renderRows({ minGradedSessions, models, ready })}
          </TableBody>
        </Table>
      ) : (
        <UnavailableValue reason={UNAVAILABLE_REASON} />
      )}
    </Section>
  );
}

function renderRows({
  models,
  ready,
  minGradedSessions,
}: {
  readonly models: readonly ModelRightSizingRow[] | undefined;
  readonly ready: boolean;
  readonly minGradedSessions: number | undefined;
}) {
  if (!(ready && models)) {
    return renderTableSkeletonRows(SKELETON_ROW_COUNT, MODEL_COLUMN_COUNT);
  }
  if (models.length === 0) {
    return (
      <TableRow className="hover:bg-transparent">
        <TableCell
          className="text-muted-foreground text-sm"
          colSpan={MODEL_COLUMN_COUNT}
        >
          No model cost in this range.
        </TableCell>
      </TableRow>
    );
  }
  return models.map((row) => (
    <ModelTableRow
      key={row.model}
      minGradedSessions={minGradedSessions}
      row={row}
    />
  ));
}

function ModelTableRow({
  row,
  minGradedSessions,
}: {
  readonly row: ModelRightSizingRow;
  readonly minGradedSessions: number | undefined;
}) {
  return (
    <TableRow>
      <TableCell>
        <div className="font-medium text-sm">{row.model}</div>
        <div className="text-muted-foreground text-xs">
          {formatUsdExact(row.usdPerSession)} per session
        </div>
      </TableCell>
      <TableCell className={NUMERIC_CELL_CLASS}>
        {formatUsdExact(row.usd)}
      </TableCell>
      <TableCell className={NUMERIC_CELL_CLASS}>
        {formatUsdExact(row.errorOutcomeUsd)}
      </TableCell>
      <TableCell className={NUMERIC_CELL_CLASS}>
        {formatCount(row.sessions)}
      </TableCell>
      <TableCell className={NUMERIC_CELL_CLASS}>
        {formatCompact(row.medianWorkTokens ?? null)}
      </TableCell>
      <TableCell>
        <ToneLabel variant={VERDICT_VARIANT[row.verdict]}>
          {MODEL_VERDICT_LABELS[row.verdict]}
        </ToneLabel>
        <div className="text-muted-foreground text-xs">
          {renderConfidence(row.confidencePct, minGradedSessions)}
        </div>
      </TableCell>
    </TableRow>
  );
}

function renderConfidence(
  confidencePct: number | undefined,
  minGradedSessions: number | undefined
): string {
  if (confidencePct === undefined) {
    return minGradedSessions === undefined
      ? `${NO_VALUE} too few sessions to grade`
      : `${NO_VALUE} needs ${formatCount(minGradedSessions)} sessions to grade`;
  }
  return `${formatPercent(confidencePct)} of cost ended in error`;
}

function describeGrading(minGradedSessions: number | undefined): string {
  const threshold =
    minGradedSessions === undefined
      ? "too few sessions in range"
      : `fewer than ${formatCount(minGradedSessions)} sessions in range`;
  return `Cost and error-outcome cost are measured. Job size counts first-pass tokens only, so replaying one cached prefix is not counted as a bigger job; the price side of the verdict divides cost by every billed token, including the cached reads this column leaves out, so these two columns do not divide into a rate. The verdict is a judgment, and a model with ${threshold} does not get one.`;
}
