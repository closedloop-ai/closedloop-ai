"use client";

import { ListEmptyReason } from "@repo/api/src/list-empty-state";
import {
  BranchesListStateKind,
  type BranchesListStateSignals,
  resolveBranchesListState,
} from "@repo/app/branches/lib/branch-list-state";
import { readApiErrorStatus } from "@repo/app/shared/api/read-api-error-status";
import { useEffect, useRef } from "react";
import {
  type ClientEventProperties,
  captureClientEvent,
} from "@/lib/analytics/client-event-sink";

export const BRANCHES_LIST_UNAVAILABLE_EVENT =
  "branches_list_unavailable_client";

export type BranchesListUnavailableMonitorInputs = BranchesListStateSignals & {
  listError: unknown;
};

export function useBranchesListUnavailableMonitor({
  listError,
  ...signals
}: BranchesListUnavailableMonitorInputs): void {
  const state = resolveBranchesListState(signals);
  const isUnavailable =
    state.kind === BranchesListStateKind.Empty &&
    state.reason === ListEmptyReason.Unavailable;
  const httpStatus = readApiErrorStatus(listError);
  const emittedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const key = isUnavailable ? String(httpStatus ?? "") : null;
    if (key === emittedKeyRef.current) {
      return;
    }
    emittedKeyRef.current = key;
    if (key === null) {
      return;
    }
    const properties: ClientEventProperties = {
      reason: ListEmptyReason.Unavailable,
      ...(httpStatus === null ? {} : { httpStatus }),
    };
    captureClientEvent(BRANCHES_LIST_UNAVAILABLE_EVENT, properties);
  });
}
