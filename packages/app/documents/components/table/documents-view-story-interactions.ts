import { ARTIFACT_PLACEMENT_FAILED_MESSAGE } from "@repo/app/projects/lib/artifact-placement-copy";
import { MANUAL_REORDER_HANDLE_NAME_PATTERN } from "@repo/app/shared/lib/manual-reorder-handle-label";
import { expect, userEvent, within } from "storybook/test";

const TITLE_AWARE_DRAG_ANNOUNCEMENT =
  /^Draggable item Test PRD was moved over droppable area .+\.$/;
export const DRAG_REORDER_PATTERN = MANUAL_REORDER_HANDLE_NAME_PATTERN;

export async function showPlacementFailure({
  canvasElement,
}: {
  canvasElement: HTMLElement;
}) {
  const canvas = within(canvasElement);
  const handle = canvas.getAllByRole("button", {
    name: DRAG_REORDER_PATTERN,
  })[0];
  handle?.focus();
  await userEvent.keyboard("{Control>}{ArrowDown}{/Control}");
  const messages = await within(canvasElement.ownerDocument.body).findAllByText(
    ARTIFACT_PLACEMENT_FAILED_MESSAGE
  );
  await expect(
    messages.find((message) => message.closest(SONNER_TOAST_SELECTOR))
  ).toBeVisible();
}

export async function assertPlacementControlsHidden({
  canvas,
}: {
  canvas: ReturnType<typeof within>;
}) {
  await expect(
    canvas.queryByRole("button", { name: DRAG_REORDER_PATTERN })
  ).toBeNull();
}

export async function assertTitleAwareDragAnnouncement(
  canvasElement: HTMLElement,
  documentIds: readonly string[]
) {
  const status = await within(canvasElement.ownerDocument.body).findByRole(
    "status"
  );
  await expect(status).toHaveTextContent(TITLE_AWARE_DRAG_ANNOUNCEMENT);
  for (const id of documentIds) {
    await expect(status).not.toHaveTextContent(id);
  }
}

export function layOutPointerRows(source: HTMLElement) {
  const rows = Array.from(
    source.ownerDocument.querySelectorAll<HTMLElement>(
      "[data-sortable-subtree-id]"
    )
  );
  if (rows[0]?.getBoundingClientRect().height !== 0) {
    return;
  }
  const topById = new Map([
    ["root", 0],
    ["child", 48],
    ["plan", 96],
  ]);
  for (const row of rows) {
    const top = topById.get(row.dataset.sortableSubtreeId ?? "");
    if (top === undefined) {
      continue;
    }
    const height = row.dataset.sortableSubtreeId === "root" ? 96 : 48;
    const box = (boxTop: number, boxHeight: number) =>
      ({
        x: 0,
        y: boxTop,
        top: boxTop,
        left: 0,
        right: 320,
        bottom: boxTop + boxHeight,
        width: 320,
        height: boxHeight,
        toJSON: () => undefined,
      }) as DOMRect;
    row.getBoundingClientRect = () => box(top, height);
    const root = row.firstElementChild;
    if (root instanceof HTMLElement) {
      root.getBoundingClientRect = () => box(top, 48);
    }
    const handle = row.querySelector<HTMLElement>(
      "[data-sortable-subtree-handle-id]"
    );
    if (handle) {
      handle.getBoundingClientRect = () => box(top, 48);
    }
  }
}

export async function assertPlacementAnnounced(canvasElement: HTMLElement) {
  const announcements = await within(
    canvasElement.ownerDocument.body
  ).findAllByText("Moved");
  await expect(
    announcements.some((announcement) => announcement.isConnected)
  ).toBe(true);
}

export function storyGridRow(
  canvasElement: HTMLElement,
  title: string
): HTMLElement {
  const row = within(canvasElement)
    .getByText(title)
    .closest<HTMLElement>("[data-grid-row]");
  if (!row) {
    throw new Error(`Documents story requires the ${title} row`);
  }
  return row;
}

export function storyRowAppearsBefore(
  canvasElement: HTMLElement,
  firstTitle: string,
  secondTitle: string
): boolean {
  const canvas = within(canvasElement);
  const firstRow = canvas
    .getByText(firstTitle)
    .closest<HTMLElement>("[role=row]");
  const secondRow = canvas
    .getByText(secondTitle)
    .closest<HTMLElement>("[role=row]");
  if (!(firstRow && secondRow)) {
    return false;
  }
  const renderedRows = [
    ...canvasElement.querySelectorAll<HTMLElement>("[role=row]"),
  ];
  return renderedRows.indexOf(firstRow) < renderedRows.indexOf(secondRow);
}

export async function openStoryRow(
  canvasElement: HTMLElement,
  title: string
): Promise<void> {
  const row = within(canvasElement)
    .getByText(title)
    .closest<HTMLElement>("[role=row]");
  if (!row) {
    throw new Error(`Hierarchy story requires the ${title} row`);
  }
  const disclosure = within(row).queryByRole("button", {
    name: "Show nested artifacts",
  });
  if (disclosure) {
    await userEvent.click(disclosure);
  }
}

export function columnDividerCount(row: HTMLElement): number {
  return [row, ...row.querySelectorAll<HTMLElement>("*")].filter((element) =>
    element.classList.contains("border-l")
  ).length;
}

export async function assertNarrowHierarchyGrid(
  canvasElement: HTMLElement,
  container: HTMLElement | null
) {
  const page = canvasElement.ownerDocument.documentElement;
  await expect(page.scrollWidth).toBeLessThanOrEqual(page.clientWidth);
  await expect(container?.scrollWidth ?? 0).toBeLessThanOrEqual(
    container?.clientWidth ?? 0
  );
  if ((container?.clientWidth ?? 0) === 0) {
    return;
  }
  await expect(
    canvasElement.querySelectorAll('[data-slot="card"]')
  ).toHaveLength(0);
  const [header] = within(canvasElement).getAllByRole("columnheader");
  const band = header?.closest<HTMLElement>(".overflow-x-auto") ?? null;
  await expect(band).not.toBeNull();
  await expect(band).not.toBe(container);
  await expect(container?.contains(band)).toBe(true);
  await expect(band?.scrollWidth ?? 0).toBeGreaterThan(band?.clientWidth ?? 0);
}

const SONNER_TOAST_SELECTOR = "[data-sonner-toast]";
