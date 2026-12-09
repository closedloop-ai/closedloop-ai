export function isSummaryMetricsLoading({
  isPending,
  isServingPreviousScope,
}: {
  isPending: boolean;
  isServingPreviousScope: boolean;
}): boolean {
  return isPending || isServingPreviousScope;
}
