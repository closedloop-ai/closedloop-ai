"use client";

import {
  focusCellFromRowClick,
  GRID_BODY_SELECTOR,
} from "@closedloop-ai/design-system/lib/grid-table-navigation";
import { resolveDragRowIdAtPoint } from "@closedloop-ai/design-system/lib/grid-table-v2-row-drag";
import { type PointerEvent, useCallback, useEffect, useRef } from "react";

export function useGridRowRangeDrag({
  enabled,
  isInteractiveTarget,
  onExtendToRow,
  onStartAtRow,
  requireModifier = false,
}: {
  enabled: boolean;
  isInteractiveTarget: (target: Element) => boolean;
  onExtendToRow: (rowId: string) => void;
  onStartAtRow: (rowId: string) => void;
  requireModifier?: boolean;
}) {
  const drag = useRef<ActiveRowDrag | null>(null);
  const latest = useRef({ isInteractiveTarget, onExtendToRow, onStartAtRow });
  useEffect(() => {
    latest.current = { isInteractiveTarget, onExtendToRow, onStartAtRow };
  });

  const endDrag = useCallback(() => {
    const active = drag.current;
    if (!active) {
      return;
    }
    drag.current = null;
    active.gridBody.classList.remove(DRAG_SELECT_SUPPRESSION_CLASS);
    for (const [type, listener] of active.listeners) {
      active.listenerTarget.removeEventListener(type, listener);
    }
    if (active.gridBody.hasPointerCapture(active.pointerId)) {
      active.gridBody.releasePointerCapture(active.pointerId);
    }
    if (active.moved) {
      swallowNextClick(active.gridBody);
    }
  }, []);

  useEffect(() => endDrag, [endDrag]);

  const onPointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (
        !beginsRangeDrag(event, requireModifier) ||
        !(event.target instanceof Element) ||
        latest.current.isInteractiveTarget(event.target)
      ) {
        return;
      }
      const row = event.currentTarget;
      const rowId = row.dataset.gridRowId;
      const gridBody = row.closest<HTMLElement>(GRID_BODY_SELECTOR);
      if (rowId === undefined || gridBody === null) {
        return;
      }
      endDrag();
      event.preventDefault();
      gridBody.ownerDocument.getSelection()?.removeAllRanges();
      focusCellFromRowClick(event.target);
      gridBody.classList.add(DRAG_SELECT_SUPPRESSION_CLASS);
      const onPointerMove = (moveEvent: Event) => {
        const active = drag.current;
        if (
          !(active && moveEvent instanceof globalThis.PointerEvent) ||
          moveEvent.pointerId !== active.pointerId
        ) {
          return;
        }
        const overRowId = resolveDragRowIdAtPoint(
          active.gridBody,
          moveEvent.clientY
        );
        if (overRowId === null || overRowId === active.lastRowId) {
          return;
        }
        if (!active.moved) {
          active.moved = true;
          active.gridBody.setPointerCapture(active.pointerId);
          latest.current.onStartAtRow(active.pressRowId);
        }
        active.lastRowId = overRowId;
        latest.current.onExtendToRow(overRowId);
      };
      const onPointerEnd = (endEvent: Event) => {
        const active = drag.current;
        if (
          active &&
          endEvent instanceof globalThis.PointerEvent &&
          endEvent.pointerId !== active.pointerId
        ) {
          return;
        }
        endDrag();
      };
      const listeners: [string, EventListener][] = [
        ["pointermove", onPointerMove],
        ["pointerup", onPointerEnd],
        ["pointercancel", onPointerEnd],
        ["lostpointercapture", onPointerEnd],
      ];
      const listenerTarget: EventTarget = gridBody.ownerDocument;
      drag.current = {
        gridBody,
        lastRowId: rowId,
        listenerTarget,
        listeners,
        moved: false,
        pointerId: event.pointerId,
        pressRowId: rowId,
      };
      for (const [type, listener] of listeners) {
        listenerTarget.addEventListener(type, listener);
      }
    },
    [endDrag, requireModifier]
  );

  return {
    rowProps: enabled ? { onPointerDown } : undefined,
  } as const;
}

function beginsRangeDrag(
  event: PointerEvent<HTMLDivElement>,
  requireModifier: boolean
): boolean {
  if (event.button !== PRIMARY_POINTER_BUTTON) {
    return false;
  }
  if (event.pointerType === TOUCH_POINTER_TYPE) {
    return false;
  }
  if (event.shiftKey || event.ctrlKey || event.metaKey) {
    return false;
  }
  return event.altKey || !requireModifier;
}

function swallowNextClick(gridBody: HTMLElement): void {
  const swallow = (event: Event) => {
    event.stopPropagation();
    event.preventDefault();
  };
  gridBody.addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(() => {
    gridBody.removeEventListener("click", swallow, { capture: true });
  }, 0);
}

const PRIMARY_POINTER_BUTTON = 0;
const TOUCH_POINTER_TYPE = "touch";

type ActiveRowDrag = {
  gridBody: HTMLElement;
  lastRowId: string;
  listeners: [string, EventListener][];
  listenerTarget: EventTarget;
  moved: boolean;
  pointerId: number;
  pressRowId: string;
};

export const DRAG_SELECT_SUPPRESSION_CLASS = "select-none";
