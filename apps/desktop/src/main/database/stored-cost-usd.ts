import { canStoreAuthoritativeCostUsd } from "@repo/api/src/constants";

export function coerceStoredCostUsd(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "bigint") {
    return Number(value);
  }
  if (typeof value === "string") {
    const parsed = Number(value);
    return value.trim() !== "" && Number.isFinite(parsed) ? parsed : null;
  }
  if (
    typeof value === "object" &&
    value !== null &&
    "toNumber" in value &&
    typeof (value as { toNumber: unknown }).toNumber === "function"
  ) {
    const parsed = (value as { toNumber: () => unknown }).toNumber();
    return typeof parsed === "number" && Number.isFinite(parsed)
      ? parsed
      : null;
  }
  return null;
}

export function publishableStoredCostUsd(value: unknown): number | null {
  const costUsd = coerceStoredCostUsd(value);
  if (
    costUsd === null ||
    costUsd < 0 ||
    !canStoreAuthoritativeCostUsd(costUsd)
  ) {
    return null;
  }
  return costUsd;
}
