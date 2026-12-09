import { ListEmptyReason } from "@repo/api/src/list-empty-state";
import {
  BranchesListStateKind,
  type BranchesListStateSignals,
  resolveBranchesListState,
} from "@repo/app/branches/lib/branch-list-state";
import {
  DeadEndFlowReason,
  DeadEndFlowState,
  DeadEndFlowTreatment,
} from "../../../shared/dead-end-telemetry-contract";
import {
  httpStatusFields,
  resolveFailedReadReason,
} from "../../hooks/dead-end-read-failure";
import type { DeadEndCause } from "../../hooks/use-dead-end-telemetry";

export type BranchesListDeadEndInputs = BranchesListStateSignals & {
  httpStatus: number | null;
};

export function resolveBranchesListDeadEnd(
  inputs: BranchesListDeadEndInputs
): DeadEndCause | null {
  const { httpStatus, ...signals } = inputs;
  const state = resolveBranchesListState(signals);
  if (state.kind !== BranchesListStateKind.Empty) {
    return null;
  }
  switch (state.reason) {
    case ListEmptyReason.Unavailable:
      return {
        treatment: DeadEndFlowTreatment.BranchesListUnavailable,
        state: DeadEndFlowState.Unavailable,
        reason: resolveFailedReadReason(httpStatus),
        retryOffered: true,
        ...httpStatusFields(httpStatus),
      };
    case ListEmptyReason.Filtered:
      return {
        treatment: DeadEndFlowTreatment.BranchesListEmpty,
        state: DeadEndFlowState.NotApplicable,
        reason: DeadEndFlowReason.FilteredOut,
        retryOffered: false,
      };
    case ListEmptyReason.Empty:
      return {
        treatment: DeadEndFlowTreatment.BranchesListEmpty,
        state: DeadEndFlowState.TrueZero,
        reason: DeadEndFlowReason.Absent,
        retryOffered: false,
      };
    default:
      return assertEmptyReasonHandled(state.reason);
  }
}

function assertEmptyReasonHandled(reason: never): never {
  throw new Error(`Unhandled Branches list empty reason: ${String(reason)}`);
}
