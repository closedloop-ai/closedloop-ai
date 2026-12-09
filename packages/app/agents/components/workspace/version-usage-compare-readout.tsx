"use client";

import type { AgentComponentKind } from "@repo/api/src/types/agent-component";
import type { AgentComponentVersionUsage } from "@repo/api/src/types/agent-component-version-usage";
import { KpiDeltaPlaceholder } from "@repo/app/insights/components/kpi-delta-placeholder";
import { DELTA_SENTIMENT_TEXT_CLASS } from "@repo/design-system/components/ui/primitives/metric-polarity";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@repo/design-system/components/ui/table";
import { cn } from "@repo/design-system/lib/utils";
import { ArrowDownIcon, ArrowUpIcon, MinusIcon } from "lucide-react";
import {
  VERSION_COMPARE_DIRECTION_WORD,
  type VersionCompareDelta,
  VersionCompareDeltaState,
  VersionCompareDirection,
  type VersionCompareRow,
  versionCompareRows,
} from "../../lib/version-usage-compare";

export function VersionUsageCompareReadout({
  baselineEntry,
  baselineLabel,
  candidateEntry,
  candidateLabel,
  isLoading,
  kind,
}: {
  baselineEntry: AgentComponentVersionUsage | undefined;
  baselineLabel: string;
  candidateEntry: AgentComponentVersionUsage | undefined;
  candidateLabel: string;
  isLoading: boolean;
  kind: AgentComponentKind;
}) {
  const rows = versionCompareRows(kind, baselineEntry, candidateEntry);
  const boundedDisclosure = isLoading ? null : firstDisclosure(rows);
  return (
    <div className="flex flex-col gap-2">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Metric</TableHead>
            <TableHead className="text-right" scope="col">
              {baselineLabel}
            </TableHead>
            <TableHead className="text-right" scope="col">
              {candidateLabel}
            </TableHead>
            <TableHead className="text-right" scope="col">
              Change
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody aria-busy={isLoading}>
          {rows.map((row) => (
            <TableRow key={row.key}>
              <TableHead
                className="font-medium text-muted-foreground"
                scope="row"
              >
                {row.label}
              </TableHead>
              <FigureCell cell={row.baseline} isLoading={isLoading} />
              <FigureCell cell={row.candidate} isLoading={isLoading} />
              <TableCell className="text-right">
                {isLoading ? (
                  <Skeleton className="ml-auto h-4 w-20" />
                ) : (
                  <DeltaCell delta={row.delta} />
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {boundedDisclosure === null ? null : (
        <p className="text-muted-foreground text-xs">{boundedDisclosure}</p>
      )}
    </div>
  );
}

function FigureCell({
  cell,
  isLoading,
}: {
  cell: VersionCompareRow["baseline"];
  isLoading: boolean;
}) {
  return (
    <TableCell
      className={cn(
        "text-right tabular-nums",
        cell.measured ? "text-foreground" : "text-muted-foreground"
      )}
    >
      {isLoading ? <Skeleton className="ml-auto h-4 w-14" /> : cell.value}
    </TableCell>
  );
}

function DeltaCell({ delta }: { delta: VersionCompareDelta }) {
  if (delta.state === VersionCompareDeltaState.Incomparable) {
    return (
      <span className="inline-flex justify-end">
        <KpiDeltaPlaceholder reason={delta.reason} variant="bare" />
      </span>
    );
  }
  return (
    <span className="inline-flex items-center justify-end gap-1.5">
      <span
        className={cn(
          "inline-flex items-center gap-1 font-medium tabular-nums",
          DELTA_SENTIMENT_TEXT_CLASS[delta.sentiment]
        )}
      >
        <DirectionGlyph direction={delta.direction} />
        <span>{delta.magnitude}</span>
        {delta.direction === VersionCompareDirection.Unchanged ? null : (
          <span className="sr-only">
            {` ${VERSION_COMPARE_DIRECTION_WORD[delta.direction]}`}
          </span>
        )}
      </span>
      {delta.percent === null ? null : (
        <span className="text-muted-foreground text-xs tabular-nums">
          {delta.percent}
        </span>
      )}
      {delta.verdict === null ? null : (
        <span className="text-muted-foreground text-xs">{delta.verdict}</span>
      )}
      {delta.state === VersionCompareDeltaState.Approximate ? (
        <span className="text-muted-foreground text-xs">approx.</span>
      ) : null}
    </span>
  );
}

function DirectionGlyph({ direction }: { direction: VersionCompareDirection }) {
  if (direction === VersionCompareDirection.Up) {
    return <ArrowUpIcon aria-hidden="true" className="size-3.5" />;
  }
  if (direction === VersionCompareDirection.Down) {
    return <ArrowDownIcon aria-hidden="true" className="size-3.5" />;
  }
  return <MinusIcon aria-hidden="true" className="size-3.5" />;
}

function firstDisclosure(rows: readonly VersionCompareRow[]): string | null {
  for (const row of rows) {
    if (
      row.delta.state === VersionCompareDeltaState.Approximate &&
      row.delta.disclosure !== null
    ) {
      return row.delta.disclosure;
    }
  }
  return null;
}
