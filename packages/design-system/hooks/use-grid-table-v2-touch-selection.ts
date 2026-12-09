"use client";

import { isInteractiveRowClickTarget } from "@closedloop-ai/design-system/lib/grid-table-navigation";
import { GRID_TABLE_V2_LONG_PRESS_MS } from "@closedloop-ai/design-system/lib/grid-table-v2-constants";
import {
  type MouseEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useRef,
} from "react";

export type GridTableV2TouchSelection<T> = {
  onClick: (
    item: T,
    event: MouseEvent<HTMLDivElement>,
    onActivate: (event: MouseEvent<HTMLDivElement>) => void
  ) => void;
  /** Prevents a navigation handler from receiving the click after a held link. */
  onClickCapture: (event: MouseEvent<HTMLDivElement>) => void;
  onContextMenu: (event: MouseEvent<HTMLDivElement>) => void;
  onPointerCancel: (event: PointerEvent<HTMLDivElement>) => void;
  onPointerDown: (item: T, event: PointerEvent<HTMLDivElement>) => void;
  onPointerMove: (event: PointerEvent<HTMLDivElement>) => void;
  onPointerUp: (event: PointerEvent<HTMLDivElement>) => void;
};

/**
 * Routes touch gestures through the grid's existing selection callbacks.
 * Long-press opens the row's menu when `onLongPress` claims it (ISS-14491),
 * and otherwise toggles; a tap toggles only after selection mode exists;
 * otherwise the tap follows the row's ordinary activation path. The one press
 * timer here serves both, in every layout: `enabled` gates only selection.
 */
export function useGridTableV2TouchSelection<T>({
  enabled,
  getCurrentItem,
  getRowId,
  hasSelection,
  onLongPress,
  onToggle,
}: {
  enabled: boolean;
  getCurrentItem: (rowId: string) => T | undefined;
  getRowId: (item: T) => string;
  hasSelection: boolean;
  /** Opens the row's menu at the press point; `false` when it offers none. */
  onLongPress?: (item: T, clientX: number, clientY: number) => boolean;
  onToggle?: (item: T) => void;
}): GridTableV2TouchSelection<T> {
  const latest = useRef({
    enabled,
    getCurrentItem,
    hasSelection,
    onLongPress,
    onToggle,
  });
  latest.current = {
    enabled,
    getCurrentItem,
    hasSelection,
    onLongPress,
    onToggle,
  };
  const pressable = isPressable(
    enabled,
    onToggle !== undefined,
    onLongPress !== undefined
  );
  const activePress = useRef<ActivePress | null>(null);
  const pressPointerType = useRef<string | null>(null);
  const suppressNextTouchClick = useRef(false);
  const stopMenuFocusGuard = useRef<(() => void) | null>(null);

  const clearActivePress = useCallback(() => {
    const active = activePress.current;
    if (active) {
      clearTimeout(active.timer);
      activePress.current = null;
    }
  }, []);

  useEffect(
    () => () => {
      clearActivePress();
      stopMenuFocusGuard.current?.();
    },
    [clearActivePress]
  );
  useEffect(() => {
    if (!pressable) {
      clearActivePress();
      pressPointerType.current = null;
      suppressNextTouchClick.current = false;
    }
  }, [clearActivePress, pressable]);

  const endPress = (event: PointerEvent<HTMLDivElement>) => {
    const active = activePress.current;
    if (active && active.pointerId === event.pointerId) {
      clearActivePress();
    }
  };

  return {
    onClickCapture: (event) => {
      if (suppressNextTouchClick.current && isRowLink(event.target)) {
        suppressNextTouchClick.current = false;
        pressPointerType.current = null;
        event.preventDefault();
        event.stopPropagation();
      }
    },
    onClick: (item, event, onActivate) => {
      if (
        event.target instanceof globalThis.Element &&
        isInteractiveRowClickTarget(event.target)
      ) {
        pressPointerType.current = null;
        suppressNextTouchClick.current = false;
        return;
      }
      const pointerType = resolveClickPointerType(
        event,
        pressPointerType.current
      );
      pressPointerType.current = null;
      if (suppressNextTouchClick.current) {
        suppressNextTouchClick.current = false;
        return;
      }
      const current = latest.current;
      if (
        current.enabled &&
        current.hasSelection &&
        current.onToggle &&
        pointerType === TOUCH_POINTER_TYPE
      ) {
        current.onToggle(item);
        return;
      }
      onActivate(event);
    },
    onContextMenu: (event) => {
      const current = latest.current;
      if (
        (current.enabled || current.onLongPress) &&
        pressPointerType.current === TOUCH_POINTER_TYPE
      ) {
        event.preventDefault();
      }
    },
    onPointerCancel: (event) => {
      const active = activePress.current;
      if (active?.pointerId === event.pointerId) {
        suppressNextTouchClick.current = true;
      }
      endPress(event);
    },
    onPointerDown: (item, event) => {
      clearActivePress();
      const current = latest.current;
      const startsOnControl =
        event.target instanceof globalThis.Element &&
        isInteractiveRowClickTarget(event.target);
      const menuLink =
        current.onLongPress !== undefined && isRowLink(event.target);
      if (
        !isPressable(
          current.enabled,
          current.onToggle !== undefined,
          current.onLongPress !== undefined
        ) ||
        event.pointerType !== TOUCH_POINTER_TYPE ||
        (startsOnControl && !menuLink)
      ) {
        pressPointerType.current = null;
        suppressNextTouchClick.current = false;
        return;
      }
      pressPointerType.current = event.pointerType;
      suppressNextTouchClick.current = false;
      const pointerId = event.pointerId;
      const ownerDocument = event.currentTarget.ownerDocument;
      activePress.current = {
        pointerId,
        rowId: getRowId(item),
        selectIfMenuUnavailable: !startsOnControl,
        timer: setTimeout(() => {
          const active = activePress.current;
          if (active?.pointerId !== pointerId) {
            return;
          }
          activePress.current = null;
          const latestPress = latest.current;
          const currentItem = latestPress.getCurrentItem(active.rowId);
          if (currentItem === undefined) {
            return;
          }
          const onMenuOpen = () => {
            stopMenuFocusGuard.current?.();
            stopMenuFocusGuard.current = keepMenuFocusThroughRelease(
              ownerDocument
            );
          };
          if (runLongPress(latestPress, currentItem, active, onMenuOpen)) {
            suppressNextTouchClick.current = true;
          }
        }, GRID_TABLE_V2_LONG_PRESS_MS),
        x: event.clientX,
        y: event.clientY,
      };
    },
    onPointerMove: (event) => {
      const active = activePress.current;
      if (
        active?.pointerId === event.pointerId &&
        Math.hypot(event.clientX - active.x, event.clientY - active.y) >
          LONG_PRESS_MOVE_TOLERANCE_PX
      ) {
        suppressNextTouchClick.current = true;
        clearActivePress();
      }
    },
    onPointerUp: endPress,
  };
}

type ActivePress = {
  pointerId: number;
  rowId: string;
  selectIfMenuUnavailable: boolean;
  timer: ReturnType<typeof setTimeout>;
  x: number;
  y: number;
};

function resolveClickPointerType(
  event: MouseEvent<HTMLDivElement>,
  pressedPointerType: string | null
): string | null {
  if (pressedPointerType !== null) {
    return pressedPointerType;
  }
  return "pointerType" in event.nativeEvent &&
    typeof event.nativeEvent.pointerType === "string"
    ? event.nativeEvent.pointerType
    : null;
}

/**
 * The one place a held press decides between the row's menu and selection
 * (ISS-14491 Q-012): the menu wins when the row offers one, and opening it
 * leaves the selection as it was; otherwise the press toggles the row, as
 * shipped. `true` when the press did something.
 */
function runLongPress<T>(
  press: {
    enabled: boolean;
    onLongPress?: (item: T, clientX: number, clientY: number) => boolean;
    onToggle?: (item: T) => void;
  },
  item: T,
  point: Pick<ActivePress, "selectIfMenuUnavailable" | "x" | "y">,
  onMenuOpen: () => void
): boolean {
  if (press.onLongPress?.(item, point.x, point.y)) {
    onMenuOpen();
    return true;
  }
  if (!(point.selectIfMenuUnavailable && press.enabled && press.onToggle)) {
    return false;
  }
  press.onToggle(item);
  return true;
}

/** A press can start: it selects, or the host offers a long-press menu. */
function isPressable(
  enabled: boolean,
  canToggle: boolean,
  hasLongPress: boolean
): boolean {
  return (enabled && canToggle) || hasLongPress;
}

function isRowLink(target: EventTarget | null): boolean {
  return (
    target instanceof globalThis.Element &&
    target.closest("a[href]") !== null
  );
}

const TOUCH_POINTER_TYPE = "touch";
const LONG_PRESS_MOVE_TOLERANCE_PX = 10;

function keepMenuFocusThroughRelease(ownerDocument: Document): () => void {
  const onMouseDown = (event: Event) => {
    event.preventDefault();
    stop();
  };
  const stop = () => {
    ownerDocument.removeEventListener("mousedown", onMouseDown, true);
    ownerDocument.removeEventListener("pointerdown", stop, true);
  };
  ownerDocument.addEventListener("mousedown", onMouseDown, true);
  ownerDocument.addEventListener("pointerdown", stop, true);
  return stop;
}
