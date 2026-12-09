"use client";

import {
  CONTINUOUS_SCROLL_REST_LOOKAHEAD_VIEWPORTS,
  continuousScrollBatchRows,
  continuousScrollLookahead,
  nearEndOfList,
  ScrollVelocityTracker,
} from "@repo/app/shared/lib/list-near-end";
import type {
  PagedListLoadRequest,
  PagedListSource,
} from "@repo/app/shared/lib/paged-list-source";
import { SESSION_REPLAY_BLOCK_SELECTOR } from "@repo/design-system/lib/vocabulary/session-replay-block";
import { useEffect, useMemo, useRef, useState } from "react";
import { useScrollRestore } from "./use-scroll-restore";

export type PagedListGroupedContinuation = {
  hasMore: boolean;
  isFetching: boolean;
  isReady: boolean;
  loadedVersion: number;
  loadMore: () => void;
  onCellNearEnd: (cellId: string) => void;
};

export function usePagedListSurface<Row, GroupRequest>({
  source,
  scrollContainer,
  grouped,
  fallbackRestoreKey = null,
  fallbackNearEnd,
  fallbackCellNearEnd,
  fallbackRowCount = 0,
}: {
  source?: PagedListSource<Row, GroupRequest>;
  scrollContainer: HTMLElement | null;
  grouped?: PagedListGroupedContinuation;
  fallbackRestoreKey?: string | null;
  fallbackNearEnd?: () => void;
  fallbackCellNearEnd?: (cellId: string) => void;
  fallbackRowCount?: number;
}) {
  const hasSource = source !== undefined;
  const isGrouped =
    source?.groupRequest !== undefined || fallbackCellNearEnd !== undefined;
  const loadMore = source?.loadMore ?? fallbackNearEnd;
  const hasMore = source?.hasMore ?? fallbackNearEnd !== undefined;
  const loadedVersion = source?.loadedVersion ?? 0;
  const rowCount = source?.rows.length ?? fallbackRowCount;
  const isFetching = source?.isFetching ?? false;
  const isFetchingNextPage = source?.isFetchingNextPage ?? false;
  const hasData = source?.hasData ?? false;
  const groupedHasMore = grouped?.hasMore ?? false;
  const groupedFetching = grouped?.isFetching ?? false;
  const groupedReady = grouped?.isReady ?? false;
  const groupedVersion = grouped?.loadedVersion ?? 0;
  const groupedLoadMore = grouped?.loadMore;
  const onCellNearEnd = grouped?.onCellNearEnd ?? fallbackCellNearEnd;
  const restoreKey = source?.restoreKey ?? fallbackRestoreKey;
  const queryIdentity = source ? JSON.stringify(source.queryIdentity) : null;
  const [pacing] = useState(() => new ContinuousScrollPacing());
  const lastNearEndRef = useRef<{
    container: HTMLElement;
    identity: string | null;
    scrollTop: number;
  } | null>(null);
  const queryReady =
    source?.hasData ||
    source?.isLoading ||
    source?.isFetching ||
    source?.isError;
  const previousQueryRef = useRef<{
    restoreKey: string | null;
    identity: string;
  } | null>(null);
  const restoreContinuation = useMemo(() => {
    if (!hasSource) {
      return undefined;
    }
    if (isGrouped && groupedLoadMore) {
      return {
        hasMore: groupedHasMore,
        isFetching: groupedFetching,
        isReady: groupedReady,
        loadedVersion: groupedVersion,
        loadMore: groupedLoadMore,
      };
    }
    if (!loadMore) {
      return undefined;
    }
    return {
      hasMore,
      isFetching: isFetchingNextPage,
      isReady: hasData,
      loadedVersion,
      loadMore,
    };
  }, [
    hasSource,
    isGrouped,
    groupedLoadMore,
    groupedHasMore,
    groupedFetching,
    groupedReady,
    groupedVersion,
    loadMore,
    hasMore,
    isFetchingNextPage,
    hasData,
    loadedVersion,
  ]);
  useScrollRestore(
    restoreKey,
    hasSource || fallbackRestoreKey !== null ? scrollContainer : null,
    restoreContinuation
  );

  useEffect(() => {
    if (queryIdentity === null) {
      previousQueryRef.current = null;
      return;
    }
    if (!queryReady) {
      return;
    }
    const previous = previousQueryRef.current;
    if (
      previous?.restoreKey === restoreKey &&
      previous.identity !== queryIdentity &&
      scrollContainer
    ) {
      scrollContainer.scrollTop = 0;
    }
    previousQueryRef.current = { restoreKey, identity: queryIdentity };
  }, [queryIdentity, queryReady, restoreKey, scrollContainer]);

  useEffect(() => {
    pacing.observeFetch(queryIdentity, isFetchingNextPage, loadedVersion);
  }, [pacing, queryIdentity, isFetchingNextPage, loadedVersion]);

  useEffect(() => {
    if (
      !(
        (hasSource || fallbackNearEnd) &&
        !isGrouped &&
        scrollContainer &&
        rowCount > 0 &&
        hasMore &&
        (!hasSource || loadedVersion > 0)
      )
    ) {
      return;
    }
    const checkNearEnd = (automatic: boolean) => {
      const read = pacing.read(queryIdentity, rowCount, scrollContainer);
      if (
        !isFetchingNextPage &&
        nearEndOfList(scrollContainer, read.lookaheadPx)
      ) {
        if (hasSource) {
          const previous = lastNearEndRef.current;
          if (
            !automatic &&
            previous?.container === scrollContainer &&
            previous.identity === queryIdentity &&
            scrollContainer.scrollTop <= previous.scrollTop
          ) {
            return;
          }
          lastNearEndRef.current = {
            container: scrollContainer,
            identity: queryIdentity,
            scrollTop: scrollContainer.scrollTop,
          };
        }
        if (read.request) {
          loadMore?.(read.request);
        } else {
          loadMore?.();
        }
      }
    };
    if (!isFetching) {
      checkNearEnd(true);
    }
    const onScroll = () => {
      pacing.recordScroll(queryIdentity, scrollContainer.scrollTop);
      checkNearEnd(false);
    };
    scrollContainer.addEventListener("scroll", onScroll, { passive: true });
    return () => scrollContainer.removeEventListener("scroll", onScroll);
  }, [
    hasSource,
    fallbackNearEnd,
    isGrouped,
    scrollContainer,
    rowCount,
    hasMore,
    isFetching,
    isFetchingNextPage,
    loadedVersion,
    loadMore,
    pacing,
    queryIdentity,
  ]);

  useEffect(() => {
    if (
      !(
        (hasSource || fallbackCellNearEnd) &&
        isGrouped &&
        scrollContainer &&
        onCellNearEnd
      )
    ) {
      return;
    }
    if (!observesCellEnds()) {
      const cells = scrollContainer.querySelectorAll<HTMLElement>(
        "[data-grid-cell-id]"
      );
      const checkVisibleCells = () => {
        for (const id of visibleCellIds(scrollContainer, cells)) {
          onCellNearEnd(id);
        }
      };
      checkVisibleCells();
      scrollContainer.addEventListener("scroll", checkVisibleCells, {
        passive: true,
      });
      return () =>
        scrollContainer.removeEventListener("scroll", checkVisibleCells);
    }
    const observer = new globalThis.IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) {
            continue;
          }
          const cell = entry.target.closest("[data-grid-cell-id]");
          const id = cell?.getAttribute("data-grid-cell-id");
          if (id !== null && id !== undefined) {
            onCellNearEnd(id);
          }
        }
      },
      {
        root: scrollContainer,
        rootMargin: `0px 0px ${CONTINUOUS_SCROLL_REST_LOOKAHEAD_VIEWPORTS * 100}% 0px`,
      }
    );
    let observedEnds = new Set<Element>();
    const syncObservedEnds = () => {
      observedEnds = syncObservedCellEnds(
        observer,
        observedEnds,
        scrollContainer
      );
    };
    syncObservedEnds();
    const mutationObserver = new globalThis.MutationObserver(syncObservedEnds);
    mutationObserver.observe(scrollContainer, {
      childList: true,
      subtree: true,
    });
    return () => {
      mutationObserver.disconnect();
      observer.disconnect();
    };
  }, [
    hasSource,
    fallbackCellNearEnd,
    isGrouped,
    scrollContainer,
    onCellNearEnd,
  ]);
}

export function visibleCellIds(
  scrollContainer: HTMLElement,
  cells: NodeListOf<HTMLElement>
): string[] {
  const root = scrollContainer.getBoundingClientRect();
  const ids: string[] = [];
  for (const cell of cells) {
    const end = cellEnd(cell);
    if (!end) {
      continue;
    }
    const bounds = end.getBoundingClientRect();
    if (
      bounds.top <=
        root.bottom +
          root.height * CONTINUOUS_SCROLL_REST_LOOKAHEAD_VIEWPORTS &&
      bounds.bottom >= root.top
    ) {
      const id = cell.dataset.gridCellId;
      if (id) {
        ids.push(id);
      }
    }
  }
  return ids;
}

function syncObservedCellEnds(
  observer: IntersectionObserver,
  observedEnds: ReadonlySet<Element>,
  scrollContainer: HTMLElement
): Set<Element> {
  const nextEnds = new Set<Element>();
  for (const cell of scrollContainer.querySelectorAll<HTMLElement>(
    "[data-grid-cell-id]"
  )) {
    const end = cellEnd(cell);
    if (end) {
      nextEnds.add(end);
    }
  }
  for (const end of observedEnds) {
    if (!nextEnds.has(end)) {
      observer.unobserve(end);
    }
  }
  for (const end of nextEnds) {
    if (!observedEnds.has(end)) {
      observer.observe(end);
    }
  }
  return nextEnds;
}

export function observesCellEnds(): boolean {
  return typeof globalThis.IntersectionObserver !== "undefined";
}

function cellEnd(cell: Element): Element | null {
  let end = cell.lastElementChild;
  while (end?.matches(SESSION_REPLAY_BLOCK_SELECTOR) && end.lastElementChild) {
    end = end.lastElementChild;
  }
  return end;
}

class ContinuousScrollPacing {
  #identity: string | null = null;
  #roundTripMs: number | null = null;
  #fetchStarted: { at: number; version: number } | null = null;
  readonly #velocity = new ScrollVelocityTracker();

  observeFetch(
    identity: string | null,
    isFetchingNextPage: boolean,
    loadedVersion: number
  ): void {
    this.#sync(identity);
    if (isFetchingNextPage) {
      this.#fetchStarted ??= { at: Date.now(), version: loadedVersion };
      return;
    }
    const started = this.#fetchStarted;
    this.#fetchStarted = null;
    if (started && loadedVersion > started.version) {
      this.#roundTripMs = Date.now() - started.at;
    }
  }

  recordScroll(identity: string | null, scrollTop: number): void {
    this.#sync(identity);
    this.#velocity.record(scrollTop, Date.now(), this.#roundTripMs);
  }

  read(
    identity: string | null,
    rowCount: number,
    scrollContainer: HTMLElement
  ): { lookaheadPx: number; request: PagedListLoadRequest | undefined } {
    this.#sync(identity);
    const pixelsPerSecond = this.#velocity.pixelsPerSecond(
      Date.now(),
      this.#roundTripMs
    );
    const rows = continuousScrollBatchRows({
      pixelsPerSecond,
      roundTripMs: this.#roundTripMs,
      pixelsPerRow: rowCount > 0 ? scrollContainer.scrollHeight / rowCount : 0,
    });
    return {
      lookaheadPx: continuousScrollLookahead(
        pixelsPerSecond,
        this.#roundTripMs
      ),
      request: rows === undefined ? undefined : { rows },
    };
  }

  #sync(identity: string | null): void {
    if (identity === this.#identity) {
      return;
    }
    this.#identity = identity;
    this.#roundTripMs = null;
    this.#fetchStarted = null;
    this.#velocity.reset();
  }
}
