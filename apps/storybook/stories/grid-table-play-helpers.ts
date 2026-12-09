import {
  COLUMN_RESIZE_KEYBOARD_STEP_PX,
  MIN_COLUMN_WIDTH_PX,
} from "@repo/design-system/lib/column-order";
import { expect, userEvent, within } from "storybook/test";

export const REORDER_HANDLE_NAME = /^Reorder .+ column, use arrow keys$/;

export const RESIZE_HANDLE_NAME = /^Resize .+ column, use arrow keys$/;

export const RESIZE_REPORT = /→ (\d+)px$/;

export function headerColumnIds(canvasElement: HTMLElement): string[] {
  const header = Array.from(
    canvasElement.querySelectorAll('[role="row"]')
  ).find((row) => !row.hasAttribute("data-grid-row"));
  if (header === undefined) {
    throw new Error("grid table rendered no header row");
  }
  return columnIdsWithin(header);
}

export function bodyRows(canvasElement: HTMLElement): Element[] {
  return Array.from(canvasElement.querySelectorAll("[data-grid-row]"));
}

export function columnIdsWithin(container: Element): string[] {
  return Array.from(container.querySelectorAll("[data-column-id]")).map(
    (cell) => cell.getAttribute("data-column-id") ?? ""
  );
}

export async function playColumnOrderAlignment(
  canvasElement: HTMLElement
): Promise<void> {
  const canvas = within(canvasElement);

  const before = headerColumnIds(canvasElement);
  await expect(before.length).toBeGreaterThan(1);
  for (const row of bodyRows(canvasElement)) {
    await expect(columnIdsWithin(row)).toEqual(before);
  }

  const handles = canvas.getAllByRole("button", {
    name: REORDER_HANDLE_NAME,
  });
  handles[1]?.focus();
  await userEvent.keyboard("{ArrowLeft}");

  const after = headerColumnIds(canvasElement);
  await expect(after[0]).toBe(before[1]);
  await expect(after[1]).toBe(before[0]);

  for (const row of bodyRows(canvasElement)) {
    await expect(columnIdsWithin(row)).toEqual(after);
  }
}

export async function playKeyboardResize(
  canvasElement: HTMLElement
): Promise<void> {
  const canvas = within(canvasElement);
  const [handle] = canvas.getAllByRole("button", {
    name: RESIZE_HANDLE_NAME,
  });
  handle?.focus();

  await userEvent.keyboard("{ArrowRight}");
  const firstStep = reportedWidth(canvas);
  await userEvent.keyboard("{ArrowRight}");
  await expect(reportedWidth(canvas) - firstStep).toBe(
    COLUMN_RESIZE_KEYBOARD_STEP_PX
  );

  for (let step = 0; step < 20; step += 1) {
    await userEvent.keyboard("{ArrowLeft}");
  }
  await expect(reportedWidth(canvas)).toBe(MIN_COLUMN_WIDTH_PX);
}

function reportedWidth(canvas: ReturnType<typeof within>): number {
  const reported = canvas.getByText(RESIZE_REPORT).textContent ?? "";
  const match = RESIZE_REPORT.exec(reported);
  if (match === null) {
    throw new Error(`no resize reported, readout was "${reported}"`);
  }
  return Number(match[1]);
}
