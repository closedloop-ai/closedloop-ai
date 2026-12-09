"use client";

import type { MergedTraceItem } from "@repo/api/src/types/branch-trace";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";

const HOUR_MS = 3_600_000;

export type TraceTimeIndexEntry = { row: number; t: string; tMs: number };

export type TimelinePlayheadController = {
  activeTimestamp: string | null;
  activeRow: number | null;
  activeHourStart: string | null;
  scrubToTimestamp(t: string): void;
  scrubToRow(row: number, flash?: boolean): void;
  registerTraceScroll(onActive: (row: number) => void): () => void;
};

export function buildTraceTimeIndex(
  items: readonly MergedTraceItem[]
): TraceTimeIndexEntry[] {
  const index: TraceTimeIndexEntry[] = [];
  items.forEach((item, row) => {
    if ("t" in item && typeof item.t === "string") {
      const tMs = Date.parse(item.t);
      if (!Number.isNaN(tMs)) {
        index.push({ row, t: item.t, tMs });
      }
    }
  });
  index.sort((a, b) => a.tMs - b.tMs);
  return index;
}

export function nearestRowForTimestamp(
  index: readonly TraceTimeIndexEntry[],
  t: string
): number | null {
  const first = index[0];
  const last = index.at(-1);
  if (first === undefined || last === undefined) {
    return null;
  }
  const target = Date.parse(t);
  if (Number.isNaN(target)) {
    return null;
  }
  if (target <= first.tMs) {
    return first.row;
  }
  if (target >= last.tMs) {
    return last.row;
  }
  let lo = 0;
  let hi = index.length - 1;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const entry = index[mid];
    if (entry === undefined) {
      break;
    }
    if (entry.tMs === target) {
      return entry.row;
    }
    if (entry.tMs < target) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const after = index[lo];
  const before = index[hi];
  if (after === undefined) {
    return before?.row ?? null;
  }
  if (before === undefined) {
    return after.row;
  }
  return Math.abs(after.tMs - target) < Math.abs(target - before.tMs)
    ? after.row
    : before.row;
}

export function nearestTimestampForRow(
  index: readonly TraceTimeIndexEntry[],
  row: number
): string | null {
  return index.find((entry) => entry.row === row)?.t ?? null;
}

function nearestIndexedTimestampByRow(
  index: readonly TraceTimeIndexEntry[],
  row: number
): string | null {
  let best: TraceTimeIndexEntry | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const entry of index) {
    const distance = Math.abs(entry.row - row);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = entry;
    }
  }
  return best?.t ?? null;
}

export function truncateToHourIso(t: string | null): string | null {
  if (t == null) {
    return null;
  }
  const ms = Date.parse(t);
  if (Number.isNaN(ms)) {
    return null;
  }
  return new Date(Math.floor(ms / HOUR_MS) * HOUR_MS).toISOString();
}

const PlayheadContext = createContext<TimelinePlayheadController | null>(null);

export type TracePlayheadProviderProps = {
  traceItems: readonly MergedTraceItem[];
  children: ReactNode;
};

export function TracePlayheadProvider({
  traceItems,
  children,
}: TracePlayheadProviderProps) {
  const [activeTimestamp, setActiveTimestamp] = useState<string | null>(null);
  const [activeRow, setActiveRow] = useState<number | null>(null);
  const index = useMemo(() => buildTraceTimeIndex(traceItems), [traceItems]);
  const scrollListeners = useRef(new Set<(row: number) => void>());

  const prevItemsRef = useRef(traceItems);
  if (prevItemsRef.current !== traceItems) {
    prevItemsRef.current = traceItems;
    if (activeTimestamp !== null) {
      setActiveTimestamp(null);
    }
    if (activeRow !== null) {
      setActiveRow(null);
    }
  }

  const scrubToTimestamp = useCallback(
    (t: string) => {
      const row = nearestRowForTimestamp(index, t);
      setActiveTimestamp(t);
      setActiveRow(row);
      if (row != null) {
        for (const listener of scrollListeners.current) {
          listener(row);
        }
      }
    },
    [index]
  );

  const scrubToRow = useCallback(
    (row: number, flash = false) => {
      const t =
        nearestTimestampForRow(index, row) ??
        nearestIndexedTimestampByRow(index, row);
      setActiveRow(row);
      if (t != null) {
        setActiveTimestamp(t);
      }
      if (flash) {
        for (const listener of scrollListeners.current) {
          listener(row);
        }
      }
    },
    [index]
  );

  const registerTraceScroll = useCallback((onActive: (row: number) => void) => {
    scrollListeners.current.add(onActive);
    return () => {
      scrollListeners.current.delete(onActive);
    };
  }, []);

  const controller = useMemo<TimelinePlayheadController>(
    () => ({
      activeTimestamp,
      activeRow,
      activeHourStart: truncateToHourIso(activeTimestamp),
      scrubToTimestamp,
      scrubToRow,
      registerTraceScroll,
    }),
    [
      activeTimestamp,
      activeRow,
      scrubToTimestamp,
      scrubToRow,
      registerTraceScroll,
    ]
  );

  return (
    <PlayheadContext.Provider value={controller}>
      {children}
    </PlayheadContext.Provider>
  );
}

export function useTracePlayhead(): TimelinePlayheadController {
  const controller = useContext(PlayheadContext);
  if (controller == null) {
    throw new Error(
      "useTracePlayhead must be used within a TracePlayheadProvider"
    );
  }
  return controller;
}
