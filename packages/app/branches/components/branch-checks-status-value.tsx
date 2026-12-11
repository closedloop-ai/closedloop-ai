"use client";

import type { ChecksStatus } from "@repo/api/src/types/branch-checks";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table";
import { ToneLabel } from "@repo/design-system/components/ui/tone-label";
import {
  CHECKS_STATUS_LABEL,
  CHECKS_STATUS_VARIANT,
} from "../lib/checks-status-display";

export type BranchChecksRollup = {
  checksPassed: number | null;
  checksStatus: ChecksStatus | null;
  checksTotal: number | null;
};

export function hasBranchChecksCount(
  rollup: BranchChecksRollup
): rollup is BranchChecksRollup & {
  checksPassed: number;
  checksTotal: number;
} {
  return rollup.checksPassed != null && rollup.checksTotal != null;
}

export function hasBranchChecksStatusValue(
  rollup: BranchChecksRollup
): boolean {
  return rollup.checksStatus != null || hasBranchChecksCount(rollup);
}

export function BranchChecksStatusValue(rollup: BranchChecksRollup) {
  const { checksStatus } = rollup;
  const variant = checksStatus
    ? CHECKS_STATUS_VARIANT[checksStatus]
    : "default";
  if (hasBranchChecksCount(rollup)) {
    return (
      <ToneLabel className="tabular-nums" variant={variant}>
        {rollup.checksPassed}/{rollup.checksTotal} passing
      </ToneLabel>
    );
  }
  if (checksStatus == null) {
    return <GridEmptyValue />;
  }
  return (
    <ToneLabel variant={variant}>{CHECKS_STATUS_LABEL[checksStatus]}</ToneLabel>
  );
}
