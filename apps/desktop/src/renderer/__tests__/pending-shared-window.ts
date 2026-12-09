import type { SharedDateRangeState } from "@repo/app/shared/hooks/use-shared-date-range";
import {
  type DateRange,
  DEFAULT_DATE_RANGE,
} from "@repo/app/shared/lib/format-utils";
import { useSyncExternalStore } from "react";

export function createPendingSharedWindow() {
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const publish = (next: SharedDateRangeState) => {
    state = next;
    for (const listener of listeners) {
      listener();
    }
  };
  const setDateRange = (dateRange: DateRange) =>
    publish({ ...state, dateRange });
  function pendingState(): SharedDateRangeState {
    return { dateRange: DEFAULT_DATE_RANGE, isPending: true, setDateRange };
  }
  let state = pendingState();
  return {
    reset: () => {
      state = pendingState();
    },
    settle: (dateRange: DateRange) =>
      publish({ dateRange, isPending: false, setDateRange }),
    useSharedDateRange: () => useSyncExternalStore(subscribe, () => state),
  };
}
