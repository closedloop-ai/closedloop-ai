"use client"

import * as React from "react"
import { ContextMenu as ContextMenuPrimitive, Slot as SlotPrimitive } from "radix-ui"

import {
  MENU_COLLISION_PADDING,
  MENU_CONTENT_CLASS_NAME,
  MENU_ITEM_CLASS_NAME,
  MENU_LABEL_CLASS_NAME,
  MENU_SEPARATOR_CLASS_NAME,
} from "@closedloop-ai/design-system/lib/menu-styles"
import { openContextMenuAt } from "@closedloop-ai/design-system/lib/context-menu-open"
import { cn } from "@closedloop-ai/design-system/lib/utils"

function ContextMenu({
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Root>) {
  return <ContextMenuPrimitive.Root data-slot="context-menu" {...props} />
}

type ContextMenuTriggerProps = React.ComponentProps<typeof ContextMenuPrimitive.Trigger> & {
  /**
   * Radix also opens the menu on a 700ms touch or pen long-press. Pass false
   * when the trigger already gives long-press its own meaning (a selectable
   * row), so one press never does two things.
   */
  longPress?: boolean
}

/**
 * Wraps exactly one element, which becomes the right-click target. A right
 * click on an editable descendant (input, textarea, contenteditable) keeps the
 * browser's own menu, so copy and paste still work inside inline editors.
 */
function ContextMenuTrigger({
  asChild,
  children,
  longPress = true,
  ...props
}: ContextMenuTriggerProps) {
  if (children == null) {
    return <ContextMenuPrimitive.Trigger asChild={asChild} data-slot="context-menu-trigger" {...props} />
  }
  return (
    <ContextMenuPrimitive.Trigger asChild data-slot="context-menu-trigger" {...props}>
      <ContextMenuTargetSlot longPress={longPress}>{children}</ContextMenuTargetSlot>
    </ContextMenuPrimitive.Trigger>
  )
}

function ContextMenuContent({
  className,
  collisionPadding = MENU_COLLISION_PADDING,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Content>) {
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.Content
        data-slot="context-menu-content"
        collisionPadding={collisionPadding}
        className={cn(MENU_CONTENT_CLASS_NAME, className)}
        {...props}
      />
    </ContextMenuPrimitive.Portal>
  )
}

function ContextMenuGroup({
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Group>) {
  return <ContextMenuPrimitive.Group data-slot="context-menu-group" {...props} />
}

function ContextMenuItem({
  className,
  inset,
  variant = "default",
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Item> & {
  inset?: boolean
  variant?: "default" | "destructive"
}) {
  return (
    <ContextMenuPrimitive.Item
      data-slot="context-menu-item"
      data-inset={inset}
      data-variant={variant}
      className={cn(MENU_ITEM_CLASS_NAME, className)}
      {...props}
    />
  )
}

function ContextMenuLabel({
  className,
  inset,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Label> & {
  inset?: boolean
}) {
  return (
    <ContextMenuPrimitive.Label
      data-slot="context-menu-label"
      data-inset={inset}
      className={cn(MENU_LABEL_CLASS_NAME, className)}
      {...props}
    />
  )
}

function ContextMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Separator>) {
  return (
    <ContextMenuPrimitive.Separator
      data-slot="context-menu-separator"
      className={cn(MENU_SEPARATOR_CLASS_NAME, className)}
      {...props}
    />
  )
}

export {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
}
type TargetSlotProps = React.HTMLAttributes<HTMLElement> & {
  children?: React.ReactNode
  "data-state"?: string
  longPress: boolean
}

/**
 * Sits between Radix's trigger and the caller's element: it receives Radix's
 * handlers, keeps the long-press ones only when asked, lets editable targets
 * keep the native menu, and turns the keyboard menu keys into the same
 * `contextmenu` event a right click raises. Radix's `data-state` moves to
 * `data-context-menu` so it never overwrites the element's own `data-state`.
 */
const ContextMenuTargetSlot = React.forwardRef<HTMLElement, TargetSlotProps>(
  function ContextMenuTargetSlot(
    {
      children,
      longPress,
      onContextMenu,
      onKeyDown,
      onPointerCancel,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      "data-state": menuState,
      ...props
    }: TargetSlotProps,
    ref
  ) {
    // Radix starts its long-press timer on pointerdown, so an editable target
    // is excluded there too; its own touch-hold keeps the native behavior.
    const pointerHandlers = longPress
      ? {
          onPointerCancel,
          onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
            if (!isEditableTarget(event.target)) {
              onPointerDown?.(event)
            }
          },
          onPointerMove,
          onPointerUp,
        }
      : undefined
    return (
      <SlotPrimitive.Slot
        {...props}
        {...pointerHandlers}
        data-context-menu={menuState}
        onContextMenu={(event: React.MouseEvent<HTMLElement>) => {
          if (!isEditableTarget(event.target)) {
            onContextMenu?.(event)
          }
        }}
        onKeyDown={(event: React.KeyboardEvent<HTMLElement>) => {
          onKeyDown?.(event)
          if (
            event.defaultPrevented ||
            !isContextMenuKey(event) ||
            isEditableTarget(event.target) ||
            !(event.target instanceof globalThis.Element)
          ) {
            return
          }
          event.preventDefault()
          openAtElement(event.target)
        }}
        ref={ref}
      >
        {children}
      </SlotPrimitive.Slot>
    )
  }
)

/**
 * Shift+F10 and the ContextMenu key. Handled here rather than left to the
 * browser because Chromium on macOS raises no `contextmenu` for Shift+F10.
 */
function isContextMenuKey(event: React.KeyboardEvent): boolean {
  return (
    event.key === "ContextMenu" ||
    (event.key === "F10" && event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey)
  )
}

function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof globalThis.HTMLElement &&
    (target.isContentEditable || target.closest(EDITABLE_SELECTOR) !== null)
  )
}

/** Raises the menu at the element's lower-left corner, as a right click there would. */
function openAtElement(element: Element) {
  const rect = element.getBoundingClientRect()
  openContextMenuAt(element, rect.left, rect.bottom)
}

const EDITABLE_SELECTOR = "input, textarea, select, [contenteditable='true']"
