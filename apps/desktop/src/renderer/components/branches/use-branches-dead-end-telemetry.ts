import type { BranchesListStateSignals } from "@repo/app/branches/lib/branch-list-state";
import { readApiErrorStatus } from "@repo/app/shared/api/read-api-error-status";
import { useCallback } from "react";
import { useDeadEndTelemetry } from "../../hooks/use-dead-end-telemetry";
import { resolveBranchesListDeadEnd } from "./branches-dead-end-cause";

export type BranchesListDeadEndTelemetryInputs = BranchesListStateSignals & {
  listError: unknown;
  isActive: boolean;
  onRetry: () => Promise<unknown>;
};

export function useBranchesListDeadEndTelemetry({
  isActive,
  listError,
  onRetry,
  ...signals
}: BranchesListDeadEndTelemetryInputs): { onRetry: () => void } {
  const { trackRetry } = useDeadEndTelemetry({
    active: isActive,
    cause: resolveBranchesListDeadEnd({
      ...signals,
      httpStatus: readApiErrorStatus(listError),
    }),
  });
  return {
    onRetry: useCallback(() => {
      trackRetry(onRetry).catch(() => undefined);
    }, [onRetry, trackRetry]),
  };
}
