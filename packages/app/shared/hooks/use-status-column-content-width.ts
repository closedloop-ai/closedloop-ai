"use client";

import { type RefObject, useLayoutEffect, useRef, useState } from "react";

export function useStatusColumnContentWidth(
  root: RefObject<HTMLDivElement | null>
) {
  const [width, setWidth] = useState(0);
  const measuredRef = useRef(0);
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) {
      return;
    }
    let cells: readonly HTMLElement[] = [];
    let observing = false;
    const measure = () => {
      if (observing || cells.length === 0) {
        return;
      }
      let largest = 0;
      for (const cell of cells) {
        const content = cell.firstElementChild;
        if (!content) {
          continue;
        }
        const style = getComputedStyle(cell);
        largest = Math.max(
          largest,
          contentExtent(content) +
            lengthPx(style.paddingLeft) +
            lengthPx(style.paddingRight) +
            lengthPx(style.borderLeftWidth) +
            lengthPx(style.borderRightWidth)
        );
      }
      const next = Math.ceil(largest);
      if (next === measuredRef.current) {
        return;
      }
      measuredRef.current = next;
      setWidth(next);
    };
    const resizeObserver =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(measure);
    const observeCells = () => {
      cells = [...element.querySelectorAll<HTMLElement>(STATUS_CELL_SELECTOR)];
      resizeObserver?.disconnect();
      observing = true;
      try {
        for (const cell of cells) {
          if (cell.firstElementChild) {
            resizeObserver?.observe(cell.firstElementChild);
          }
        }
      } finally {
        observing = false;
      }
      measure();
    };
    observeCells();
    const mutationObserver =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver((records) => {
            if (records.some(changesStatusCells)) {
              observeCells();
            }
          });
    mutationObserver?.observe(element, { childList: true, subtree: true });
    return () => {
      mutationObserver?.disconnect();
      resizeObserver?.disconnect();
    };
  });
  return width;
}

function contentExtent(content: Element): number {
  return Math.max(content.scrollWidth, content.getBoundingClientRect().width);
}

function lengthPx(value: string): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

const STATUS_CELL_SELECTOR =
  '[data-column-id="status"][role="cell"], [data-column-id="status"][role="gridcell"]';

function changesStatusCells(record: MutationRecord): boolean {
  return (
    (record.target instanceof Element &&
      record.target.closest(STATUS_CELL_SELECTOR) !== null) ||
    [...record.addedNodes, ...record.removedNodes].some(containsStatusCell)
  );
}

function containsStatusCell(node: Node): boolean {
  return (
    node instanceof Element &&
    (node.matches(STATUS_CELL_SELECTOR) ||
      node.querySelector(STATUS_CELL_SELECTOR) !== null)
  );
}
