import { userEvent } from "storybook/test";

/**
 * Right-clicks `row` at its center, on the grid cell there, as a reader's
 * right-click does: the row menu opens where the pointer is, and the press
 * focuses that cell rather than the list around the row.
 */
export async function rightClickRow(row: HTMLElement) {
  const box = row.getBoundingClientRect();
  const clientX = box.left + box.width / 2;
  const clientY = box.top + box.height / 2;
  const cells = [...row.querySelectorAll<HTMLElement>(ROW_CELL)];
  const cell = cells.find((candidate) => {
    const cellBox = candidate.getBoundingClientRect();
    return cellBox.left <= clientX && clientX <= cellBox.right;
  });
  if (!cell) {
    throw new Error("Expected a grid cell under the row's center");
  }
  await userEvent.pointer({
    coords: { clientX, clientY },
    keys: "[MouseRight]",
    target: cell,
  });
}

/** A grid row's cell, or a cell of a row inside an ARIA table. */
const ROW_CELL = '[data-grid-cell], [role="cell"]';
