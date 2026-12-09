import { formatNumber } from "../../shared/lib/format-utils";

export const MyTasksPagedUnit = {
  TopLevelTasks: "top-level artifacts",
  Tasks: "artifacts",
} as const;
export type MyTasksPagedUnit =
  (typeof MyTasksPagedUnit)[keyof typeof MyTasksPagedUnit];

type RangeReadoutInput = {
  from: number;
  to: number;
  total: number;
  unit: MyTasksPagedUnit;
  isTotalPartial: boolean;
};

export function resolveMyTasksRangeReadout({
  from,
  to,
  total,
  unit,
  isTotalPartial,
}: RangeReadoutInput): string {
  const totalLabel = isTotalPartial
    ? `${formatNumber(total)}+`
    : formatNumber(total);
  return `Showing ${formatNumber(from)}-${formatNumber(to)} of ${totalLabel} ${unit}`;
}

type CardReadoutInput = {
  isNarrowed: boolean;
  shownCount: number;
  offset: number;
  pageCount: number;
  total: number;
};

export type MyTasksCardReadout = {
  readout: string;
  note: string | null;
};

export function resolveMyTasksShownOnPageNote(
  shownCount: number,
  pageCount: number
): string {
  return `Only ${formatNumber(shownCount)} of this page's ${formatNumber(pageCount)} artifacts are shown.`;
}

export function resolveMyTasksCardReadout({
  isNarrowed,
  shownCount,
  offset,
  pageCount,
  total,
}: CardReadoutInput): MyTasksCardReadout {
  const isPageNarrowed = isNarrowed || shownCount !== pageCount;
  const readout = resolveMyTasksRangeReadout({
    from: pageCount === 0 ? 0 : offset + 1,
    isTotalPartial: false,
    to: offset + pageCount,
    total,
    unit: MyTasksPagedUnit.Tasks,
  });
  return {
    note: isPageNarrowed
      ? resolveMyTasksShownOnPageNote(shownCount, pageCount)
      : null,
    readout,
  };
}

export type MyTasksTruncation = {
  isTotalPartial: boolean;
  note: string | null;
};

export function resolveMyTasksTruncation(
  loaded: number,
  assignedTotal: number
): MyTasksTruncation {
  if (loaded >= assignedTotal) {
    return { isTotalPartial: false, note: null };
  }
  return {
    isTotalPartial: true,
    note: `Counted from the first ${formatNumber(loaded)} assigned artifacts.`,
  };
}
