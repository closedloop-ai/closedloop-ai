import type { MouseEvent } from "react";
import { focusCellFromRowClick, isInteractiveRowClickTarget } from "./grid-table-navigation";

export function gridRowActionProps<T>(
  item: T,
  renderedItems: readonly T[],
  onRowClick?: (item: T, event: MouseEvent<HTMLDivElement>, items: readonly T[]) => void
) {
  return {
    ...(onRowClick ? GRID_ROW_ACTION_ANALYTICS_PROPS : undefined),
    onMouseDown: onRowClick ? preventGridRowSelectionText : undefined,
    onClick(event: MouseEvent<HTMLDivElement>) {
      if (event.target instanceof Element) {
        if (isInteractiveRowClickTarget(event.target)) {
          return;
        }
        focusCellFromRowClick(event.target);
      }
      onRowClick?.(item, event, renderedItems);
    },
  };
}

export function preventGridRowSelectionText(event: MouseEvent<HTMLElement>) {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.altKey ||
    !(event.shiftKey || event.metaKey || event.ctrlKey) ||
    !(event.target instanceof globalThis.Element) ||
    isInteractiveRowClickTarget(event.target) ||
    event.target.closest(ROW_SELECTION_EDITABLE_SELECTOR)
  ) {
    return;
  }
  event.preventDefault();
  focusCellFromRowClick(event.target);
}

const ROW_SELECTION_EDITABLE_SELECTOR =
  "[contenteditable]:not([contenteditable='false']), [role='textbox'], [role='separator'], [data-grid-row-drag-handle]";

export const GRID_ROW_ACTION_ANALYTICS_PROPS = {
  "data-analytics-action": "true",
  "data-analytics-label": "Select row",
  "data-analytics-label-source": JSON.stringify(["Select row"]),
} as const;
