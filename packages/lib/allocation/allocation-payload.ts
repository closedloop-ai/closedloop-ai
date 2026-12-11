import { PHASE_OPERATION_CLASS } from "./allocation-contract";
import type { AllocationSqlInput } from "./allocation-sql-types";

export function allocationSqlPayload(input: AllocationSqlInput) {
  return {
    units: input.units,
    segments: input.segments,
    operations: input.operations,
    workItemRecipients: [...input.workItemRecipients],
    recipients: input.recipients,
    phaseClasses: PHASE_OPERATION_CLASS,
    pricing: input.pricing,
  };
}
