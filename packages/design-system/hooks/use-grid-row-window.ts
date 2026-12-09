"use client";

import { useIsomorphicLayoutEffect } from "@closedloop-ai/design-system/hooks/use-isomorphic-layout-effect";
import {
  GRID_TABLE_ROW_HEIGHT_PX,
  type GridRowWindow,
  isSameGridRowWindow,
  resolveGridRowScrollTop,
  resolveGridRowWindow,
  seedGridRowWindow,
  wholeGridRowPopulation,
} from "@closedloop-ai/design-system/lib/grid-row-window";
import {
  GRID_BODY_SELECTOR,
  GRID_ROW_SELECTOR,
} from "@closedloop-ai/design-system/lib/grid-table-navigation";
import { resolveScrollParent } from "@closedloop-ai/design-system/lib/scroll-parent";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";

const useMeasureEffect = useIsomorphicLayoutEffect;

type GridRowGeometry = {
  rowHeightPx: number;
  rowsOffsetPx: number;
  stickyInsetPx: number;
  viewportHeightPx: number;
};

const UNMEASURED_GEOMETRY: GridRowGeometry = {
  rowHeightPx: GRID_TABLE_ROW_HEIGHT_PX,
  rowsOffsetPx: 0,
  stickyInsetPx: 0,
  viewportHeightPx: 0,
};

export function useGridRowWindow({
  enabled,
  rowCount,
}: {
  enabled: boolean;
  rowCount: number;
}): {
  attachRowsAnchor: (node: HTMLElement | null) => void;
  rowWindow: GridRowWindow;
  scrollRowIntoView: (index: number) => void;
} {
  const seedsBeforePaint = useSyncExternalStore(
    subscribeToNothing,
    seedsOnClientMount,
    seedsOnServerOrHydration
  );
  const [rowWindow, setRowWindow] = useState<GridRowWindow>(() =>
    enabled && seedsBeforePaint
      ? seedGridRowWindow(rowCount)
      : wholeGridRowPopulation(rowCount)
  );
  const geometry = useRef<GridRowGeometry>(UNMEASURED_GEOMETRY);
  const scroller = useRef<HTMLElement | null>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const hasMeasured = useRef(false);
  const rows = useRef(rowCount);
  rows.current = rowCount;
  const [anchorGeneration, setAnchorGeneration] = useState(0);

  const attachRowsAnchor = useCallback((node: HTMLElement | null) => {
    const previous = anchor.current;
    if (previous === node) {
      return;
    }
    anchor.current = node;
    if (hasMeasured.current || node === null) {
      setAnchorGeneration((generation) => generation + 1);
    }
  }, []);

  const settle = useCallback((next: GridRowWindow) => {
    setRowWindow((previous) =>
      isSameGridRowWindow(previous, next) ? previous : next
    );
  }, []);

  useMeasureEffect(() => {
    hasMeasured.current = true;
    const rowsAnchor = anchor.current;
    if (!(enabled && rowsAnchor)) {
      scroller.current = null;
      geometry.current = UNMEASURED_GEOMETRY;
      settle(wholeGridRowPopulation(rowCount));
      return;
    }
    const scrollElement = resolveScrollParent(rowsAnchor);
    scroller.current = scrollElement;
    if (!scrollElement) {
      geometry.current = UNMEASURED_GEOMETRY;
      settle(wholeGridRowPopulation(rowCount));
      return;
    }
    const refreshGeometry = () => {
      geometry.current = {
        rowHeightPx: measureRowHeightPx(rowsAnchor),
        rowsOffsetPx:
          rowsAnchor.getBoundingClientRect().top -
          scrollElement.getBoundingClientRect().top +
          scrollElement.scrollTop,
        stickyInsetPx: measureStickyInsetPx(rowsAnchor),
        viewportHeightPx: scrollElement.clientHeight,
      };
    };
    const applyWindow = () => {
      settle(
        resolveGridRowWindow({
          rowCount: rows.current,
          rowHeightPx: geometry.current.rowHeightPx,
          rowsOffsetPx: geometry.current.rowsOffsetPx,
          scrollTop: scrollElement.scrollTop,
          viewportHeightPx: geometry.current.viewportHeightPx,
        })
      );
    };
    const remeasure = () => {
      refreshGeometry();
      applyWindow();
    };
    remeasure();
    let frame = 0;
    const onScroll = () => {
      if (frame !== 0) {
        return;
      }
      frame = globalThis.requestAnimationFrame(() => {
        frame = 0;
        applyWindow();
      });
    };
    scrollElement.addEventListener("scroll", onScroll, { passive: true });
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(remeasure);
    observer?.observe(scrollElement);
    return () => {
      if (frame !== 0) {
        globalThis.cancelAnimationFrame(frame);
      }
      scrollElement.removeEventListener("scroll", onScroll);
      observer?.disconnect();
    };
  }, [anchorGeneration, enabled, rowCount, settle]);

  const scrollRowIntoView = useCallback((index: number) => {
    const scrollElement = scroller.current;
    if (!scrollElement) {
      return;
    }
    const scrollTop = resolveGridRowScrollTop({
      index,
      rowCount: rows.current,
      rowHeightPx: geometry.current.rowHeightPx,
      rowsOffsetPx: geometry.current.rowsOffsetPx,
      scrollTop: scrollElement.scrollTop,
      stickyInsetPx: geometry.current.stickyInsetPx,
      viewportHeightPx: geometry.current.viewportHeightPx,
    });
    if (scrollTop !== null) {
      scrollElement.scrollTop = scrollTop;
    }
  }, []);

  return { attachRowsAnchor, rowWindow, scrollRowIntoView };
}

function measureRowHeightPx(rowsAnchor: HTMLElement): number {
  let sibling = rowsAnchor.nextElementSibling;
  while (sibling) {
    if (sibling.matches(GRID_ROW_SELECTOR)) {
      const height = sibling.getBoundingClientRect().height;
      return height > 0 ? height : GRID_TABLE_ROW_HEIGHT_PX;
    }
    sibling = sibling.nextElementSibling;
  }
  return GRID_TABLE_ROW_HEIGHT_PX;
}

function measureStickyInsetPx(rowsAnchor: HTMLElement): number {
  let inset = 0;
  let node: Element | null = rowsAnchor;
  while (node && !node.matches(GRID_BODY_SELECTOR)) {
    let sibling = node.previousElementSibling;
    while (sibling) {
      if (globalThis.getComputedStyle(sibling).position === "sticky") {
        inset += sibling.getBoundingClientRect().height;
      }
      sibling = sibling.previousElementSibling;
    }
    node = node.parentElement;
  }
  return inset;
}

function subscribeToNothing(): () => void {
  return () => undefined;
}

function seedsOnClientMount(): boolean {
  return true;
}

function seedsOnServerOrHydration(): boolean {
  return false;
}
