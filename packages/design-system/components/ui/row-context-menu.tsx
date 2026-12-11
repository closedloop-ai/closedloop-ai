"use client";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "@closedloop-ai/design-system/components/ui/context-menu";
import { openContextMenuAt } from "@closedloop-ai/design-system/lib/context-menu-open";
import {
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useRef,
  useState,
} from "react";

export const RowContextMenuOrigin = {
  Keyboard: "keyboard",
  Pointer: "pointer",
  Touch: "touch",
} as const;
export type RowContextMenuOrigin =
  (typeof RowContextMenuOrigin)[keyof typeof RowContextMenuOrigin];

export type RowContextMenuRequest = {
  origin: RowContextMenuOrigin;
  /** Register a selection update that runs only when the menu opens. */
  onOpen?: (callback: () => void) => void;
};

/** A row's context menu content, or `null` when the row offers nothing. */
export type RowContextMenuRenderer<T> = (
  item: T,
  request?: RowContextMenuRequest
) => ReactNode;

export type RowContextMenu<T> = {
  /** The one menu a table mounts; `null` when the table has no renderer. */
  menu: ReactNode;
  /** Rows keep their open-menu tint until the shared menu closes (#10237). */
  openState: (item: T) => "open" | "closed" | undefined;
  onRowContextMenu: (item: T, event: MouseEvent<HTMLElement>) => void;
  onRowPointerDown: (event: PointerEvent<HTMLElement>) => void;
  /** Shift+F10 and the Menu key open the focused row's menu (ISS-14491 Q-013). */
  onRowKeyDown: (item: T, event: KeyboardEvent<HTMLElement>) => void;
  /**
   * A touch long-press, timed by the row's touch handling, opens the menu at
   * the press point (ISS-14491 Q-012). `false` when the row offers nothing;
   * absent when the table has no renderer, so no press timer starts for it.
   */
  onRowLongPress?: (item: T, clientX: number, clientY: number) => boolean;
  /** The handlers for a row element with no handlers of its own to compose. */
  rowProps: (item: T) => {
    onContextMenu: (event: MouseEvent<HTMLElement>) => void;
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
    onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  };
};

/**
 * One floating context menu for every row of a table (ISS-14491). The table
 * spreads `rowProps(item)` on each row and mounts `menu` once.
 *
 * A mouse right-click, a `contextmenu` the platform raises, or Shift+F10 / the
 * Menu key on a focused row (handled here on every OS) opens it. Touch presses
 * are left to the row's own long-press timer, which calls
 * `onRowLongPress`; that is why the Radix trigger is a hidden element the
 * handler re-dispatches to rather than the row itself: a trigger on the row
 * would also start Radix's own touch long-press, a second timer. A row whose renderer returns
 * nothing, and a right-click inside a text field, keep the browser's menu.
 */
export function useRowContextMenu<T>(
  render: RowContextMenuRenderer<T> | undefined,
  resolveItem?: (item: T) => T | undefined
): RowContextMenu<T> {
  const triggerRef = useRef<HTMLSpanElement>(null);
  const lastPointerType = useRef<string | null>(null);
  const [target, setTarget] = useState<{
    item: T;
    origin: RowContextMenuOrigin;
  } | null>(null);
  // The cell a keyboard open came from, which gets focus back on close.
  const keyboardOrigin = useRef<HTMLElement | null>(null);
  // A list refresh can replace or remove the row while its menu is open.
  const currentItem = target
    ? (resolveItem ? resolveItem(target.item) : target.item)
    : undefined;
  const open = (
    item: T,
    clientX: number,
    clientY: number,
    origin: RowContextMenuOrigin
  ): boolean => {
    if (!render) {
      return false;
    }
    let afterOpen: (() => void) | undefined;
    const content = render(item, {
      origin,
      onOpen: (callback) => {
        afterOpen = callback;
      },
    });
    if (content === null || content === undefined || content === false) {
      return false;
    }
    setTarget({ item, origin });
    afterOpen?.();
    const trigger = triggerRef.current;
    if (trigger) {
      openContextMenuAt(trigger, clientX, clientY);
    }
    return true;
  };
  const onRowContextMenu: RowContextMenu<T>["onRowContextMenu"] = (
    item,
    event
  ) => {
    if (
      !render ||
      event.defaultPrevented ||
      contextMenuPointerType(event, lastPointerType.current) === "touch" ||
      isEditableTarget(event.target)
    ) {
      return;
    }
    keyboardOrigin.current = null;
    if (open(item, event.clientX, event.clientY, RowContextMenuOrigin.Pointer)) {
      event.preventDefault();
    }
  };
  const onRowKeyDown: RowContextMenu<T>["onRowKeyDown"] = (item, event) => {
    if (
      event.defaultPrevented ||
      !isMenuKey(event) ||
      isEditableTarget(event.target) ||
      !(event.target instanceof globalThis.HTMLElement)
    ) {
      return;
    }
    const origin = event.target;
    const rect = origin.getBoundingClientRect();
    keyboardOrigin.current = origin;
    if (open(item, rect.left, rect.bottom, RowContextMenuOrigin.Keyboard)) {
      // Claimed so Windows and Linux do not also open the browser's own menu.
      event.preventDefault();
    } else {
      keyboardOrigin.current = null;
    }
  };
  const onRowLongPress = (
    item: T,
    clientX: number,
    clientY: number
  ): boolean => {
    keyboardOrigin.current = null;
    return open(item, clientX, clientY, RowContextMenuOrigin.Touch);
  };
  const onRowPointerDown: RowContextMenu<T>["onRowPointerDown"] = (event) => {
    lastPointerType.current = event.pointerType;
  };
  return {
    menu: render ? (
      <ContextMenu
        modal={false}
        onOpenChange={(open) => {
          if (!open) {
            setTarget(null);
          }
        }}
      >
        <ContextMenuTrigger aria-hidden className="hidden" ref={triggerRef} />
        {target === null || currentItem === undefined ? null : (
          <ContextMenuContent
            onCloseAutoFocus={(event) => {
              const origin = keyboardOrigin.current;
              keyboardOrigin.current = null;
              if (origin?.isConnected) {
                event.preventDefault();
                origin.focus();
              }
            }}
          >
            {render(currentItem, { origin: target.origin })}
          </ContextMenuContent>
        )}
      </ContextMenu>
    ) : null,
    openState: (item) => {
      if (!render) {
        return undefined;
      }
      return currentItem !== undefined && currentItem === item
        ? "open"
        : "closed";
    },
    onRowContextMenu,
    onRowKeyDown,
    onRowLongPress: render ? onRowLongPress : undefined,
    onRowPointerDown,
    rowProps: (item) => ({
      onContextMenu: (event) => onRowContextMenu(item, event),
      onKeyDown: (event) => onRowKeyDown(item, event),
      onPointerDown: onRowPointerDown,
    }),
  };
}

function contextMenuPointerType(
  event: MouseEvent<HTMLElement>,
  lastPointerType: string | null
): string | null {
  const native = event.nativeEvent;
  return "pointerType" in native && typeof native.pointerType === "string"
    ? native.pointerType
    : lastPointerType;
}

/** Shift+F10 (fn+Shift+F10 on a Mac keyboard) or the Menu key, nothing else. */
function isMenuKey(event: KeyboardEvent<HTMLElement>): boolean {
  if (event.altKey || event.ctrlKey || event.metaKey) {
    return false;
  }
  return (
    (event.key === "ContextMenu" && !event.shiftKey) ||
    (event.key === "F10" && event.shiftKey)
  );
}

function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof globalThis.Element &&
    target.closest(EDITABLE_TARGET_SELECTOR) !== null
  );
}

const EDITABLE_TARGET_SELECTOR =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
