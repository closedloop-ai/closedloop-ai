import { ChecksStatus } from "@repo/api/src/types/branch-checks";
import type { ToneLabelVariant } from "@repo/design-system/components/ui/tone-label";

export const CHECKS_STATUS_VARIANT: Record<ChecksStatus, ToneLabelVariant> = {
  [ChecksStatus.Passing]: "success",
  [ChecksStatus.Failing]: "destructive",
  [ChecksStatus.Pending]: "warning",
  [ChecksStatus.Unknown]: "default",
};

export const CHECKS_STATUS_LABEL: Record<ChecksStatus, string> = {
  [ChecksStatus.Passing]: "Checks passing",
  [ChecksStatus.Failing]: "Checks failing",
  [ChecksStatus.Pending]: "Checks pending",
  [ChecksStatus.Unknown]: "Checks unknown",
};
