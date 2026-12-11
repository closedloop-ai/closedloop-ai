import type { Locator } from "@playwright/test";

export async function headerWidth(header: Locator): Promise<number> {
  const box = await header.boundingBox();
  if (!box) {
    throw new Error("The column header has no measurable bounds");
  }
  return box.width;
}

export async function leftEdge(locator: Locator): Promise<number> {
  const box = await locator.first().boundingBox();
  if (!box) {
    throw new Error("The grid cell has no measurable bounds");
  }
  return box.x;
}

export function backgroundAlpha(
  cell: Locator,
  pseudoElement?: "::before"
): Promise<number> {
  return cell.evaluate((element, pseudo) => {
    const canvas = element.ownerDocument.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d");
    const view = element.ownerDocument.defaultView;
    if (!(context && view)) {
      throw new Error("Grid pin surface cannot be measured");
    }
    context.fillStyle = "rgba(0, 0, 0, 0)";
    context.fillStyle = view.getComputedStyle(element, pseudo).backgroundColor;
    context.fillRect(0, 0, 1, 1);
    return context.getImageData(0, 0, 1, 1).data[3];
  }, pseudoElement);
}

export async function pinnedCellIsTopmost(
  pinned: Locator,
  covered: Locator,
  sample: "center" | "covered-right-edge" = "center"
): Promise<boolean> {
  const coveredElement = await covered.elementHandle();
  if (!coveredElement) {
    throw new Error("Overlapping grid cells have no measurable bounds");
  }
  const outcome = await pinned
    .evaluate(measurePinnedCellSample, { coveredElement, sample })
    .then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error })
    );
  try {
    await coveredElement.dispose();
  } catch (cleanupError) {
    if (!outcome.ok) {
      throw new AggregateError(
        [outcome.error, cleanupError],
        "Grid sample failed and its element handle could not be released"
      );
    }
    throw cleanupError;
  }
  if (!outcome.ok) {
    throw outcome.error;
  }
  return outcome.value;
}

export function measurePinnedCellSample(
  element: Element,
  {
    coveredElement,
    sample,
  }: {
    coveredElement: Element;
    sample: "center" | "covered-right-edge";
  }
): boolean {
  if (element.ownerDocument !== coveredElement.ownerDocument) {
    throw new Error("Grid overlap must be sampled in one document");
  }
  if (
    element.getClientRects().length === 0 ||
    coveredElement.getClientRects().length === 0
  ) {
    throw new Error("Overlapping grid cells have no measurable bounds");
  }
  const pinnedBox = element.getBoundingClientRect();
  const coveredBox = coveredElement.getBoundingClientRect();
  const left = Math.max(pinnedBox.x, coveredBox.x);
  const right = Math.min(
    pinnedBox.x + pinnedBox.width,
    coveredBox.x + coveredBox.width
  );
  const top = Math.max(pinnedBox.y, coveredBox.y);
  const bottom = Math.min(
    pinnedBox.y + pinnedBox.height,
    coveredBox.y + coveredBox.height
  );
  if (left >= right || top >= bottom) {
    throw new Error("Grid cells do not overlap at the tested scroll position");
  }
  const x =
    sample === "covered-right-edge"
      ? Math.max(left + 0.5, right - 2)
      : (left + right) / 2;
  const topmost = element.ownerDocument.elementFromPoint(x, (top + bottom) / 2);
  return topmost === element || element.contains(topmost);
}

export async function hoverCellInPlace(cell: Locator): Promise<void> {
  const box = await cell.boundingBox();
  if (!box) {
    throw new Error("The grid cell has no measurable bounds");
  }
  await cell.page().mouse.move(box.x + box.width / 2, box.y + box.height / 2);
}

export async function centreOf(
  locator: Locator
): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox();
  if (!box) {
    throw new Error("The grid element has no measurable bounds");
  }
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
