import { useCallback } from "react";
import { useSharedDateRange } from "../../hooks/use-shared-date-range";
import { useTableViewStorageKey } from "../../hooks/use-table-view-storage-key";
import type { DateRange } from "../../lib/format-utils";
import { SHARED_WINDOW_REMEMBERED_VIEW } from "../../lib/shared-window-remembered-view";
import { contractHarness } from "./contract-harness";

const SURFACE = "desktop";

export const SHARED_WINDOW_CONTRACT_HARNESS = contractHarness(
  SHARED_WINDOW_REMEMBERED_VIEW,
  SURFACE,
  {
    alternates: { dateRange: "90d" },
    corrupt: { dateRange: "1y" },
    samples: { dateRange: "30d" },
    useSurface: useSharedWindowSurface,
  }
);

function useSharedWindowSurface() {
  const { dateRange, setDateRange } = useSharedDateRange(SURFACE);
  const { authSettled } = useTableViewStorageKey({
    keyPrefix: SHARED_WINDOW_REMEMBERED_VIEW.keyPrefix,
    persistKey: SURFACE,
  });
  const set = useCallback(
    (_field: "dateRange", value: DateRange) => setDateRange(value),
    [setDateRange]
  );
  return { isReady: authSettled, set, value: { dateRange } };
}
