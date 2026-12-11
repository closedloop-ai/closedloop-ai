export function reportableSpendUsd(
  totalSpendUsd: number | null | undefined
): number | null {
  if (totalSpendUsd == null || !Number.isFinite(totalSpendUsd)) {
    return null;
  }
  return totalSpendUsd > 0 ? totalSpendUsd : null;
}

export function isAnomalousSpendTotal(
  totalSpendUsd: number | null | undefined
): boolean {
  if (totalSpendUsd == null) {
    return false;
  }
  return !Number.isFinite(totalSpendUsd) || totalSpendUsd < 0;
}
