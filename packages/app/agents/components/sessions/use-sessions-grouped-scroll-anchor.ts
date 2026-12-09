"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  observesCellEnds,
  type PagedListGroupedContinuation,
  visibleCellIds,
} from "../../../shared/hooks/use-paged-list-surface";

type GroupAnchor = {
  container: HTMLElement;
  header: HTMLElement;
  layoutKey: string;
  queryKey: string;
  top: number;
};

export function useSessionsGroupedScrollAnchor({
  continuation,
  enabled,
  layoutKey,
  queryKey,
  tableScrollRef,
}: {
  continuation?: PagedListGroupedContinuation;
  enabled: boolean;
  layoutKey: string;
  queryKey: string;
  tableScrollRef?: (node: HTMLElement | null) => void;
}) {
  const scrollNodeRef = useRef<HTMLElement | null>(null);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const [enabledContainer, setContainer] = useState<HTMLElement | null>(null);
  const container = enabled ? enabledContainer : null;
  const anchorRef = useRef<GroupAnchor | null>(null);
  const observedCellsRef = useRef<Set<string>>(new Set());
  const suppressedCellsRef = useRef<Set<string>>(new Set());
  const continuationRef = useRef(continuation);
  continuationRef.current = continuation;
  const onCellNearEnd = useCallback((cellId: string) => {
    if (suppressedCellsRef.current.has(cellId)) {
      return;
    }
    observedCellsRef.current.add(cellId);
    continuationRef.current?.onCellNearEnd(cellId);
  }, []);
  const groupedContinuation = useMemo(
    () =>
      enabled && continuation
        ? { ...continuation, onCellNearEnd }
        : continuation,
    [continuation, enabled, onCellNearEnd]
  );
  const registerScrollContainer = useCallback(
    (node: HTMLElement | null) => {
      scrollNodeRef.current = node;
      if (enabledRef.current) {
        setContainer(node);
      }
      tableScrollRef?.(node);
    },
    [tableScrollRef]
  );
  useLayoutEffect(() => {
    if (enabled) {
      setContainer(scrollNodeRef.current);
    }
  }, [enabled]);

  useLayoutEffect(() => {
    if (!(enabled && container)) {
      anchorRef.current = null;
      observedCellsRef.current.clear();
      suppressedCellsRef.current.clear();
      return;
    }

    const previous = anchorRef.current;
    if (previous?.queryKey !== queryKey) {
      observedCellsRef.current.clear();
      suppressedCellsRef.current.clear();
    }
    if (
      previous?.container === container &&
      previous.queryKey === queryKey &&
      previous.layoutKey !== layoutKey &&
      previous.header.isConnected
    ) {
      const top =
        previous.header.getBoundingClientRect().top -
        container.getBoundingClientRect().top;
      const shift = top - previous.top;
      if (Number.isFinite(shift) && shift !== 0) {
        for (const cellId of precedingObservedCells(
          container,
          previous.header,
          observedCellsRef.current
        )) {
          suppressedCellsRef.current.add(cellId);
        }
        observedCellsRef.current.clear();
        container.scrollTop += shift;
      }
    }
    anchorRef.current = visibleDownstreamGroupAnchor(
      container,
      layoutKey,
      queryKey
    );
  });

  useEffect(() => {
    if (!(enabled && container)) {
      return;
    }
    const capture = () => {
      anchorRef.current = visibleDownstreamGroupAnchor(
        container,
        layoutKey,
        queryKey
      );
    };
    container.addEventListener("scroll", capture, { passive: true });
    return () => container.removeEventListener("scroll", capture);
  }, [container, enabled, layoutKey, queryKey]);

  useEffect(() => {
    if (!(enabled && container)) {
      return;
    }
    const onReaderInput = () => {
      const suppressed = suppressedCellsRef.current;
      suppressedCellsRef.current = new Set();
      observedCellsRef.current.clear();
      if (suppressed.size > 0 && observesCellEnds()) {
        for (const cellId of visibleCellIds(
          container,
          container.querySelectorAll<HTMLElement>("[data-grid-cell-id]")
        )) {
          if (suppressed.has(cellId)) {
            onCellNearEnd(cellId);
          }
        }
      }
    };
    for (const event of ["wheel", "touchstart", "pointerdown", "keydown"]) {
      container.addEventListener(event, onReaderInput, { passive: true });
    }
    return () => {
      for (const event of ["wheel", "touchstart", "pointerdown", "keydown"]) {
        container.removeEventListener(event, onReaderInput);
      }
    };
  }, [container, enabled, onCellNearEnd]);

  return { groupedContinuation, registerScrollContainer };
}

function visibleDownstreamGroupAnchor(
  container: HTMLElement,
  layoutKey: string,
  queryKey: string
): GroupAnchor | null {
  const viewport = container.getBoundingClientRect();
  let isFirstHeader = true;
  let anchor: GroupAnchor | null = null;
  for (const header of container.querySelectorAll<HTMLElement>(
    "[data-grid-group-toggle]"
  )) {
    if (isFirstHeader) {
      isFirstHeader = false;
      continue;
    }
    const bounds = header.getBoundingClientRect();
    if (bounds.bottom > viewport.top && bounds.top < viewport.bottom) {
      anchor = {
        container,
        header,
        layoutKey,
        queryKey,
        top: bounds.top - viewport.top,
      };
    }
  }
  return anchor;
}

function precedingObservedCells(
  container: HTMLElement,
  header: HTMLElement,
  observed: ReadonlySet<string>
): Set<string> {
  const preceding = new Set<string>();
  for (const cell of container.querySelectorAll<HTMLElement>(
    "[data-grid-cell-id]"
  )) {
    const cellId = cell.getAttribute("data-grid-cell-id");
    if (
      cellId &&
      observed.has(cellId) &&
      cell.compareDocumentPosition(header) ===
        globalThis.Node.DOCUMENT_POSITION_FOLLOWING
    ) {
      preceding.add(cellId);
    }
  }
  return preceding;
}
