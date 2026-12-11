"use client";

import { GRID_NAV_CELL_ROLE } from "@closedloop-ai/design-system/lib/grid-table-navigation";
import { cn } from "@closedloop-ai/design-system/lib/utils";

export function InlineEditFeedback({
  alignEnd = false,
  className,
  id,
  message,
  truncate = false,
}: Readonly<InlineEditFeedbackProps>) {
  return (
    <span
      className={cn(
        INLINE_EDIT_FEEDBACK_CLASS,
        truncate && "truncate leading-4",
        alignEnd && "text-right",
        className
      )}
      id={id}
      role="alert"
      title={truncate ? message : undefined}
    >
      {message}
    </span>
  );
}

export type InlineEditFeedbackProps = {
  message: string;
  id?: string;
  alignEnd?: boolean;
  truncate?: boolean;
  className?: string;
};

export function refocusInlineEditControlIfOwned(
  control: HTMLElement | null
): boolean {
  if (!control) {
    return false;
  }
  const { activeElement, body } = control.ownerDocument;
  if (
    activeElement !== null &&
    activeElement !== body &&
    activeElement !== control &&
    !isOwningGridContainer(activeElement, control)
  ) {
    return false;
  }
  control.focus();
  return control.ownerDocument.activeElement === control;
}

function isOwningGridContainer(element: Element, control: HTMLElement) {
  return (
    element === control.closest(OWNING_CELL_SELECTOR) ||
    element === control.closest(OWNING_ROW_SELECTOR)
  );
}

const OWNING_CELL_SELECTOR = `[role="${GRID_NAV_CELL_ROLE}"]`;
const OWNING_ROW_SELECTOR = '[role="row"]';

export const INLINE_EDIT_FEEDBACK_CLASS =
  "font-normal text-destructive text-xs";
