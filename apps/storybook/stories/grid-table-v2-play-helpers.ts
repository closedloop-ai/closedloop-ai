import { isGridChromeRowId } from "@repo/design-system/lib/grid-table-v2-chrome-rows";
import { fireEvent } from "storybook/test";

export function renderedRowIds(canvasElement: HTMLElement): string[] {
  return Array.from(
    canvasElement.querySelectorAll<HTMLElement>("[data-grid-row-id]")
  )
    .map((row) => row.dataset.gridRowId ?? "")
    .filter((rowId) => !isGridChromeRowId(rowId));
}

export function selectedRowIds(canvasElement: HTMLElement): string[] {
  return Array.from(
    canvasElement.querySelectorAll<HTMLElement>(
      '[data-grid-row-id][aria-selected="true"]'
    )
  ).map((row) => row.dataset.gridRowId ?? "");
}

export function renderedGroups(
  canvasElement: HTMLElement
): { label: string; rowIds: string[] }[] {
  return Array.from(
    canvasElement.querySelectorAll<HTMLElement>('[role="rowgroup"]')
  ).map((section) => ({
    label: section.querySelector("[aria-expanded] span")?.textContent ?? "",
    rowIds: renderedRowIds(section),
  }));
}

export function gridTemplateTracks(canvasElement: HTMLElement): string[] {
  const row = canvasElement.querySelector<HTMLElement>("[data-grid-row-id]");
  if (!row) {
    throw new Error("grid rendered no body rows");
  }
  return row.style.gridTemplateColumns.split(" ").filter(Boolean);
}

export function rowCell(
  canvasElement: HTMLElement,
  rowId: string,
  columnId: string
): HTMLElement {
  const row = canvasElement.querySelector<HTMLElement>(
    `[data-grid-row-id="${rowId}"]`
  );
  if (!row) {
    throw new Error(`no rendered row for ${rowId}`);
  }
  const cell = row.querySelector<HTMLElement>(`[data-column-id="${columnId}"]`);
  if (!cell) {
    throw new Error(`no ${columnId} cell in ${rowId}`);
  }
  return cell;
}

export function focusRowCell(
  canvasElement: HTMLElement,
  rowId: string,
  columnId: string
): void {
  rowCell(canvasElement, rowId, columnId).focus();
}

export function clickRowCell(
  canvasElement: HTMLElement,
  rowId: string,
  columnId: string,
  modifiers: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean } = {}
): void {
  fireEvent.click(rowCell(canvasElement, rowId, columnId), modifiers);
}
