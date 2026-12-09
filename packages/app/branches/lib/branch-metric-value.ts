import {
  BranchMetricAvailability,
  type BranchMetricDisclosure,
  type BranchMetricResult,
} from "@repo/api/src/types/branch-metrics";

export type DisplayableBranchMetricValue = {
  partial: boolean;
  value: number;
  disclosure?: BranchMetricDisclosure;
};

export function isDisplayableBranchMetricNumber(
  value: number | null | undefined
): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= Number.MAX_SAFE_INTEGER
  );
}

export function displayableBranchMetricValue(
  result: BranchMetricResult<number> | undefined
): DisplayableBranchMetricValue | null {
  if (
    !result ||
    (result.state !== BranchMetricAvailability.Complete &&
      result.state !== BranchMetricAvailability.Partial) ||
    !isDisplayableBranchMetricNumber(result.value)
  ) {
    return null;
  }
  return {
    partial: result.state === BranchMetricAvailability.Partial,
    value: result.value,
    ...(result.state === BranchMetricAvailability.Partial
      ? { disclosure: result.disclosure }
      : {}),
  };
}

export function shippedClampedBranchMetricValue(
  result: BranchMetricResult<number> | undefined
): DisplayableBranchMetricValue | null {
  if (
    !result ||
    (result.state !== BranchMetricAvailability.Complete &&
      result.state !== BranchMetricAvailability.Partial) ||
    result.value === null
  ) {
    return null;
  }
  return {
    partial: result.state === BranchMetricAvailability.Partial,
    value: Math.max(0, result.value),
    ...(result.state === BranchMetricAvailability.Partial
      ? { disclosure: result.disclosure }
      : {}),
  };
}
