import {
  BranchMetricAvailability,
  BranchMetricDisclosure,
  type BranchMetricResult,
} from "@repo/api/src/types/branch-metrics";
import { locPerDollarFromLines } from "@repo/api/src/utils/loc-per-dollar";

export type BranchPenseroPointsInput = {
  points: number;
  hasFailedAcquisitionDay: boolean;
  hasAmbiguousPoints: boolean;
  hasUnreadablePointValues: boolean;
};

export function calculateDetailPenseroPointsPerDollar(
  numerator: BranchPenseroPointsInput | null | undefined,
  totalCost: BranchMetricResult<number>
): BranchMetricResult<number> | undefined {
  if (!numerator) {
    return undefined;
  }
  if (!(Number.isFinite(numerator.points) && numerator.points >= 0)) {
    return unavailable();
  }
  if (totalCost.state === BranchMetricAvailability.NotApplicable) {
    return notApplicable();
  }
  if (totalCost.state === BranchMetricAvailability.NoData) {
    return noData();
  }
  if (totalCost.value === null) {
    return unavailable();
  }
  if (
    totalCost.state === BranchMetricAvailability.Partial &&
    totalCost.value === 0
  ) {
    return unavailable();
  }
  if (totalCost.value <= 0) {
    return notApplicable();
  }
  const value = locPerDollarFromLines(numerator.points, totalCost.value);
  return value === null ? unavailable() : partial(value, numerator);
}

function partial(
  value: number,
  numerator: BranchPenseroPointsInput
): BranchMetricResult<number> {
  return {
    state: BranchMetricAvailability.Partial,
    value,
    disclosure: penseroDisclosure(numerator),
  };
}

function penseroDisclosure(
  numerator: BranchPenseroPointsInput
): BranchMetricDisclosure {
  return PENSERO_DISCLOSURE_BY_SHORTFALL[
    `${numerator.hasFailedAcquisitionDay}:${numerator.hasAmbiguousPoints}:${numerator.hasUnreadablePointValues}`
  ];
}

function unavailable(): BranchMetricResult<number> {
  return { state: BranchMetricAvailability.Unavailable, value: null };
}

function notApplicable(): BranchMetricResult<number> {
  return { state: BranchMetricAvailability.NotApplicable, value: null };
}

function noData(): BranchMetricResult<number> {
  return { state: BranchMetricAvailability.NoData, value: null };
}

const PENSERO_DISCLOSURE_BY_SHORTFALL: Record<
  `${boolean}:${boolean}:${boolean}`,
  BranchMetricDisclosure
> = {
  "false:false:false": BranchMetricDisclosure.PenseroAcquisitionIncomplete,
  "true:false:false": BranchMetricDisclosure.PenseroAcquisitionDaysFailed,
  "false:true:false": BranchMetricDisclosure.PenseroAttributionAmbiguous,
  "false:false:true": BranchMetricDisclosure.PenseroPointValuesUnreadable,
  "true:true:false":
    BranchMetricDisclosure.PenseroDaysFailedAndAttributionAmbiguous,
  "true:false:true":
    BranchMetricDisclosure.PenseroDaysFailedAndPointValuesUnreadable,
  "false:true:true":
    BranchMetricDisclosure.PenseroAttributionAmbiguousAndPointValuesUnreadable,
  "true:true:true":
    BranchMetricDisclosure.PenseroDaysFailedAttributionAmbiguousAndPointValuesUnreadable,
};
