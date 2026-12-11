import type { SessionDetailErrorKind } from "@repo/app/agents/components/detail/agent-session-detail-states";
import { readApiErrorStatus } from "@repo/app/shared/api/read-api-error-status";
import { useLoadingStall } from "@repo/app/shared/hooks/use-loading-stall";
import { useCallback } from "react";
import {
  type DeadEndTelemetry,
  useDeadEndTelemetry,
} from "../../hooks/use-dead-end-telemetry";
import {
  resolveSessionDetailDeadEnd,
  resolveSessionsListDeadEnd,
  type SessionsListDeadEndInputs,
} from "./dead-end-cause";
import { SESSIONS_LIST_STALL_THRESHOLDS } from "./sessions-list-stall-thresholds";

export type SessionsListDeadEndTelemetryInputs = Omit<
  SessionsListDeadEndInputs,
  "httpStatus"
> & {
  listError: unknown;
  isActive: boolean;
  onRetry: () => Promise<unknown>;
  onClearFiltersAndReload: () => Promise<unknown>;
};

export function useSessionsListDeadEndTelemetry({
  onRetry,
  onClearFiltersAndReload,
  listError,
  isActive,
  ...inputs
}: SessionsListDeadEndTelemetryInputs): {
  onRetry: () => void;
  onClearFiltersAndReload: () => void;
} {
  const { trackRetry } = useDeadEndTelemetry({
    active: isActive,
    cause: resolveSessionsListDeadEnd({
      ...inputs,
      httpStatus: readApiErrorStatus(listError),
    }),
  });
  return {
    onClearFiltersAndReload: useCallback(() => {
      trackRetry(onClearFiltersAndReload).catch(() => undefined);
    }, [onClearFiltersAndReload, trackRetry]),
    onRetry: useCallback(() => {
      trackRetry(onRetry).catch(() => undefined);
    }, [onRetry, trackRetry]),
  };
}

export type SessionDetailDeadEndTelemetryInputs = {
  isLoading: boolean;
  isError: boolean;
  hasSession: boolean;
  errorKind: SessionDetailErrorKind | undefined;
  error: unknown;
};

export function useSessionDetailDeadEndTelemetry(
  inputs: SessionDetailDeadEndTelemetryInputs
): DeadEndTelemetry {
  const stallPhase = useLoadingStall(
    inputs.isLoading && !inputs.hasSession,
    SESSIONS_LIST_STALL_THRESHOLDS
  );
  return useDeadEndTelemetry({
    cause: resolveSessionDetailDeadEnd({
      errorKind: inputs.errorKind,
      hasSession: inputs.hasSession,
      httpStatus: readApiErrorStatus(inputs.error),
      isError: inputs.isError,
      isLoading: inputs.isLoading,
      stallPhase,
    }),
  });
}
