"use client";

import { useCallback, useRef } from "react";
import { z } from "zod";
import {
  DATE_RANGES,
  type DateRange,
  DEFAULT_DATE_RANGE,
} from "../lib/format-utils";
import {
  SCOPED_SHARED_WINDOW_SURFACES,
  SHARED_WINDOW_REMEMBERED_VIEW,
} from "../lib/shared-window-remembered-view";
import { useOwnRecordStore } from "../remembered-view/remembered-view-stores";
import { useRememberedView } from "../remembered-view/use-remembered-view";
import { useLocalStorageState } from "./use-local-storage-state";

const DEFAULT_RANGE: DateRange = DEFAULT_DATE_RANGE;

function storageKey(surface: string): string {
  return `shared:date-range:${surface}`;
}

export type SharedDateRangeState<Range extends DateRange = DateRange> = {
  dateRange: Range;
  setDateRange: (range: Range) => void;
  isPending: boolean;
};

export function useSharedDateRange(
  surface: string,
  defaultRange?: DateRange
): SharedDateRangeState<DateRange>;
export function useSharedDateRange<Range extends DateRange>(
  surface: string,
  defaultRange: Range | undefined,
  ranges: readonly Range[]
): SharedDateRangeState<Range>;
export function useSharedDateRange(
  surface: string,
  defaultRange: DateRange = DEFAULT_RANGE,
  ranges: readonly DateRange[] = DATE_RANGES
): SharedDateRangeState<DateRange> {
  const migrated = useRef(false);
  if (!migrated.current) {
    migrated.current = true;
    migrateLegacyKey(surface);
  }

  const [raw, setRaw] = useLocalStorageState<string>(
    storageKey(surface),
    defaultRange
  );
  const scoped = SCOPED_SHARED_WINDOW_SURFACES.has(surface);
  const scopedStore = useOwnRecordStore(SHARED_WINDOW_REMEMBERED_VIEW, surface);
  const sharedWindow = useRememberedView(SHARED_WINDOW_REMEMBERED_VIEW, {
    store: scopedStore,
  });
  const chosen = scoped ? sharedWindow.value.dateRange : raw;

  const dateRange = ranges.find((range) => range === chosen) ?? defaultRange;

  const { setDateRange: rememberDateRange } = sharedWindow;
  const setDateRange = useCallback(
    (range: DateRange) => {
      if (scoped) {
        rememberDateRange(range);
        return;
      }
      setRaw(range);
    },
    [rememberDateRange, scoped, setRaw]
  );

  return {
    dateRange,
    isPending: scoped && !sharedWindow.isReady,
    setDateRange,
  };
}

const rangeSchema = z.enum(DATE_RANGES);

function migrateLegacyKey(surface: string): void {
  if (typeof localStorage === "undefined") {
    return;
  }
  try {
    const key = storageKey(surface);
    if (localStorage.getItem(key) !== null) {
      return;
    }

    const legacyKey = `insights:dashboard-range:${surface}`;
    const legacy = localStorage.getItem(legacyKey);
    if (legacy) {
      const result = rangeSchema.safeParse(legacy);
      if (result.success) {
        localStorage.setItem(key, JSON.stringify(result.data));
      }
    }
  } catch {}
}
