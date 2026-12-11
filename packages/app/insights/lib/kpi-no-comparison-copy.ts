import { KpiDeltaBasis } from "@closedloop-ai/loops-api/insights";

export const KPI_NOT_COMPUTED_REASON =
  "We don't calculate a comparison for this metric yet.";

export const KPI_NO_COMPARISON_REASON: Record<
  KpiDeltaBasis,
  string | undefined
> = {
  [KpiDeltaBasis.Computed]: undefined,
  [KpiDeltaBasis.NotComputed]: KPI_NOT_COMPUTED_REASON,
};

export function kpiNoComparisonReason(
  deltaBasis: KpiDeltaBasis | undefined
): string | undefined {
  if (
    deltaBasis === undefined ||
    !Object.hasOwn(KPI_NO_COMPARISON_REASON, deltaBasis)
  ) {
    return undefined;
  }
  return KPI_NO_COMPARISON_REASON[deltaBasis];
}
