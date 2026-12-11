import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";

export async function dragGridRowToGroup(
  page: Page,
  row: Locator,
  group: Locator,
  {
    acceptsDrop = true,
    from,
    useLocatorDrag = false,
  }: { acceptsDrop?: boolean; from?: Locator; useLocatorDrag?: boolean } = {}
): Promise<void> {
  const source = from ?? row.locator("a[href]").first();
  const header = group.locator("[data-grid-group-header]").first();
  const target = (await header.count()) > 0 ? header : group;
  const rowId = await row.getAttribute("data-grid-row-id");
  if (!rowId) {
    throw new Error("Grid row drag source lacks its row id");
  }
  await expect(source).toBeVisible();
  await expect(target).toBeVisible();
  await source.scrollIntoViewIfNeeded();
  const sourceBox = await source.boundingBox();
  if (!sourceBox) {
    throw new Error("Grid row drag source has no pointer geometry");
  }
  const sourceX = sourceBox.x + Math.min(8, sourceBox.width / 2);
  const sourceY = sourceBox.y + sourceBox.height / 2;
  const hitSource = await source.evaluate(
    (element, point) =>
      element.contains(globalThis.document.elementFromPoint(point.x, point.y)),
    { x: sourceX, y: sourceY }
  );
  expect(hitSource).toBe(true);
  await page.evaluate(() => {
    globalThis.document.body.removeAttribute("data-e2e-target-transfer");
    globalThis.document.body.removeAttribute("data-e2e-group-drop");
    globalThis.document.body.removeAttribute("data-e2e-drop-row-id");
  });
  await recordNextDragOrigin(page);
  const body = page.locator("body");
  const observeTarget = async () => {
    await target.evaluate((element) => {
      element.addEventListener(
        "dragover",
        (event) => {
          const dragEvent = event as DragEvent;
          globalThis.document.body.dataset.e2eTargetTransfer =
            dragEvent.dataTransfer?.types.includes("text/grid-row-id")
              ? "present"
              : "missing";
        },
        { capture: true }
      );
    });
    if (acceptsDrop) {
      await group.evaluate((element) => {
        element.addEventListener(
          "drop",
          (event) => {
            const dragEvent = event as DragEvent;
            globalThis.document.body.dataset.e2eGroupDrop = "seen";
            globalThis.document.body.dataset.e2eDropRowId =
              dragEvent.dataTransfer?.getData("text/grid-row-id") ?? "";
          },
          { capture: true }
        );
      });
    }
  };

  if (useLocatorDrag) {
    await observeTarget();
    await source.dragTo(target, {
      sourcePosition: {
        x: Math.min(8, sourceBox.width / 2),
        y: sourceBox.height / 2,
      },
    });
    await expect(body).toHaveAttribute("data-e2e-drag-origin-row-id", rowId);
  } else {
    await page.mouse.move(sourceX, sourceY);
    await page.mouse.down();
    await page.mouse.move(sourceX + 48, sourceY, { steps: 4 });
    await expect(body).toHaveAttribute("data-e2e-drag-origin-row-id", rowId);

    await target.scrollIntoViewIfNeeded();
    const targetBox = await target.boundingBox();
    if (!targetBox) {
      throw new Error("Grid row drag target has no pointer geometry");
    }
    await observeTarget();
    const targetX = targetBox.x + targetBox.width / 2;
    const targetY = targetBox.y + targetBox.height / 2;
    await page.mouse.move(targetX, targetY, { steps: 16 });
    await page.mouse.move(targetX, targetY - 1);
    await page.mouse.up();
  }

  await expect(body).toHaveAttribute("data-e2e-target-transfer", "present");
  if (acceptsDrop) {
    await expect(body).toHaveAttribute("data-e2e-drop-row-id", rowId);
    await expect(body).toHaveAttribute("data-e2e-group-drop", "seen");
  }
}

export async function dragAcrossGridRows(
  page: Page,
  first: Locator,
  second: Locator
): Promise<void> {
  const start = await settledPressPoint(first, INERT_EDGE_OFFSET_PX);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  const end = await settledPressPoint(second, INERT_EDGE_OFFSET_PX);
  await page.mouse.move(end.x, end.y, { steps: 16 });
  await page.mouse.up();
}

/**
 * Where to press `element`, `xOffset` px in from its left edge at its vertical
 * centre, once its box holds still for a frame and that point hits it.
 *
 * ISS-14784: a box read once goes stale when content mounts above a list that
 * has already painted its rows. The rows move down, and a press at the old
 * point lands on the column header that now sits there.
 */
export async function settledPressPoint(
  element: Locator,
  xOffset: number
): Promise<{ x: number; y: number }> {
  let point: { x: number; y: number } | null = null;
  await expect(async () => {
    const probe = await element.evaluate(async (node, offset) => {
      const before = node.getBoundingClientRect();
      await new Promise((resolveFrame) =>
        globalThis.requestAnimationFrame(resolveFrame)
      );
      const after = node.getBoundingClientRect();
      const x = after.x + offset;
      const y = after.y + after.height / 2;
      const held =
        before.x === after.x &&
        before.y === after.y &&
        before.width === after.width &&
        before.height === after.height;
      const hit = globalThis.document.elementFromPoint(x, y);
      const describeHit =
        hit === null
          ? "nothing"
          : `${hit.tagName.toLowerCase()}${hit.getAttribute("role") ? `[role=${hit.getAttribute("role")}]` : ""}`;
      const owner = hit?.closest("[data-grid-group-header],[data-grid-row-id]");
      const ownerLabel =
        owner?.getAttribute("data-grid-row-id") ??
        (owner ? "group header" : "no grid element");
      return {
        detail: `box ${before.y}->${after.y} (h ${after.height}), point ${x},${y} hit ${describeHit} in ${ownerLabel}`,
        point: held && node.contains(hit) ? { x, y } : null,
      };
    }, xOffset);
    point = probe.point;
    expect(point, probe.detail).not.toBeNull();
  }).toPass({ timeout: SETTLE_TIMEOUT_MS });
  if (point === null) {
    throw new Error("Grid element never settled under the pointer");
  }
  return point;
}

/**
 * Record on `body[data-e2e-drag-origin-row-id]` the row the next native
 * `dragstart` leaves from. A pointer drag must wait for it before its long
 * move: under Playwright's drag interception only the moves made after
 * `dragstart` become `dragover`, so a move finished first never reaches the
 * target (ISS-14811).
 */
export async function recordNextDragOrigin(page: Page): Promise<void> {
  await page.evaluate(() => {
    globalThis.document.body.removeAttribute("data-e2e-drag-origin-row-id");
    const recordDragOrigin = (event: DragEvent) => {
      const target = event.target;
      globalThis.document.body.dataset.e2eDragOriginRowId =
        target instanceof globalThis.Element
          ? (target
              .closest("[data-grid-row-id]")
              ?.getAttribute("data-grid-row-id") ?? "none")
          : "none";
      globalThis.document.removeEventListener(
        "dragstart",
        recordDragOrigin,
        true
      );
    };
    globalThis.document.addEventListener("dragstart", recordDragOrigin, true);
  });
}

const SETTLE_TIMEOUT_MS = 10_000;
/** The press lands this far inside a row, clear of its cells' controls. */
export const INERT_EDGE_OFFSET_PX = 2;
