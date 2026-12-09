import {
  deriveListEmptyReason,
  ListEmptyReason,
  type ListEmptyStateSignals,
} from "@repo/api/src/list-empty-state";
import {
  resolveSessionDetailAbsence,
  SessionDetailAbsence,
} from "@repo/app/agents/components/detail/agent-session-detail-absence";
import type { SessionDetailErrorKind } from "@repo/app/agents/components/detail/agent-session-detail-states";
import type { LoadingStallPhase } from "@repo/app/shared/lib/loading-stall-phase";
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

export type SessionsListDeadEndInputs = {
  isTableLoading: boolean;
  hasRenderableData: boolean;
  hasLoadingLabel: boolean;
  stallPhase: LoadingStallPhase;
  visibleRowCount: number;
  emptySignals: ListEmptyStateSignals;
  isSyncing: boolean;
  httpStatus: number | null;
};

export function resolveSessionsListDeadEnd(
  inputs: SessionsListDeadEndInputs
): DeadEndCause | null {
  if (inputs.isTableLoading && !inputs.hasRenderableData) {
    return resolveListStallDeadEnd(inputs.stallPhase);
  }
  if (inputs.hasLoadingLabel || inputs.visibleRowCount > 0) {
    return null;
  }
  return resolveListEmptyDeadEnd(inputs);
}

export type SessionDetailDeadEndInputs = {
  isLoading: boolean;
  isError: boolean;
  hasSession: boolean;
  errorKind: SessionDetailErrorKind | undefined;
  httpStatus: number | null;
  stallPhase: LoadingStallPhase;
};

export function resolveSessionDetailDeadEnd(
  inputs: SessionDetailDeadEndInputs
): DeadEndCause | null {
  if (inputs.hasSession) {
    return null;
  }
  const absence = resolveSessionDetailAbsence({
    errorKind: inputs.errorKind,
    isError: inputs.isError,
    isLoading: inputs.isLoading,
  });
  switch (absence) {
    case SessionDetailAbsence.Loading:
      return resolveDetailStallDeadEnd(inputs.stallPhase);
    case SessionDetailAbsence.ProviderError:
      return resolveDetailProviderErrorDeadEnd(inputs.httpStatus);
    case SessionDetailAbsence.ErroredAbsent:
      return {
        treatment: DeadEndFlowTreatment.SessionDetailNotFound,
        state: DeadEndFlowState.TrueZero,
        reason: DeadEndFlowReason.Absent,
        retryOffered: false,
        ...httpStatusFields(inputs.httpStatus),
      };
    case SessionDetailAbsence.UnresolvedAbsent:
      return {
        treatment: DeadEndFlowTreatment.SessionDetailNotFound,
        state: DeadEndFlowState.Unknown,
        reason: DeadEndFlowReason.Unclassified,
        retryOffered: false,
      };
    default:
      return assertAbsenceHandled(absence);
  }
}

function resolveListStallDeadEnd(
  stallPhase: LoadingStallPhase
): DeadEndCause | null {
  if (stallPhase === "none") {
    return null;
  }
  return {
    treatment: DeadEndFlowTreatment.SessionsListStalled,
    state: DeadEndFlowState.Loading,
    reason: DeadEndFlowReason.LoadingThresholdExceeded,
    retryOffered: false,
  };
}

function resolveListEmptyDeadEnd({
  emptySignals,
  httpStatus,
  isSyncing,
}: {
  emptySignals: ListEmptyStateSignals;
  httpStatus: number | null;
  isSyncing: boolean;
}): DeadEndCause {
  const emptyReason = deriveListEmptyReason(emptySignals);
  if (emptyReason === ListEmptyReason.Unavailable) {
    return {
      treatment: DeadEndFlowTreatment.SessionsListUnavailable,
      state: DeadEndFlowState.Unavailable,
      reason: isSyncing
        ? DeadEndFlowReason.NotYetSynced
        : resolveFailedReadReason(httpStatus),
      retryOffered: !isSyncing,
      ...(isSyncing ? {} : httpStatusFields(httpStatus)),
    };
  }
  if (emptyReason === ListEmptyReason.Filtered) {
    return {
      treatment: DeadEndFlowTreatment.SessionsListEmpty,
      state: DeadEndFlowState.NotApplicable,
      reason: DeadEndFlowReason.FilteredOut,
      retryOffered: false,
    };
  }
  return {
    treatment: DeadEndFlowTreatment.SessionsListEmpty,
    state: DeadEndFlowState.TrueZero,
    reason: DeadEndFlowReason.Absent,
    retryOffered: false,
  };
}

function resolveDetailStallDeadEnd(
  stallPhase: LoadingStallPhase
): DeadEndCause | null {
  if (stallPhase === "none") {
    return null;
  }
  return {
    treatment: DeadEndFlowTreatment.SessionDetailStalled,
    state: DeadEndFlowState.Loading,
    reason: DeadEndFlowReason.LoadingThresholdExceeded,
    retryOffered: false,
  };
}

function resolveDetailProviderErrorDeadEnd(
  httpStatus: number | null
): DeadEndCause {
  return {
    treatment: DeadEndFlowTreatment.SessionDetailUnavailable,
    state: DeadEndFlowState.Unavailable,
    reason: resolveFailedReadReason(httpStatus),
    retryOffered: false,
    ...httpStatusFields(httpStatus),
  };
}

function assertAbsenceHandled(absence: never): never {
  throw new Error(`Unhandled session-detail absence: ${String(absence)}`);
}
