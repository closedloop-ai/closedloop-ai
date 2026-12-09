import { MANUAL_REORDER_HANDLE_NAME_PATTERN } from "@repo/app/shared/lib/manual-reorder-handle-label";
import { within } from "@testing-library/react";

export function rowDragHandle(row: HTMLElement): HTMLElement {
  return within(row).getByRole("button", {
    name: MANUAL_REORDER_HANDLE_NAME_PATTERN,
  });
}
