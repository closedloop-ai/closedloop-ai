import { formatNumber } from "../../shared/lib/format-utils";

export const DetailTabUnit = {
  Sessions: { one: "session", many: "sessions" },
  Branches: { one: "branch", many: "branches" },
  Invocations: { one: "invocation", many: "invocations" },
} as const;
export type DetailTabUnit = (typeof DetailTabUnit)[keyof typeof DetailTabUnit];

export function detailTabTruncationReadout({
  rendered,
  total,
  isTotalPartial,
  unit,
}: {
  rendered: number;
  total: number;
  isTotalPartial: boolean;
  unit: DetailTabUnit;
}): string | null {
  if (!isTotalPartial && total <= rendered) {
    return null;
  }
  const noun = total === 1 && !isTotalPartial ? unit.one : unit.many;
  const totalLabel = isTotalPartial
    ? `${formatNumber(total)}+`
    : formatNumber(total);
  return `Showing ${formatNumber(rendered)} of ${totalLabel} ${noun}`;
}
