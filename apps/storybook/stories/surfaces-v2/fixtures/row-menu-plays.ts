import { expect, userEvent, waitFor, within } from "storybook/test";
import { rightClickRow } from "../../support/row-context-menu-pointer";
import { selectListRows } from "./bulk-tag-fixtures";

/**
 * ISS-14491 AC-2 and AC-3 ("copy asana"): selects the rows titled `titles` the
 * way a reader does (with `select`, a grid row click by default), then
 * right-clicks the first of them and returns the menu that opens for the
 * selection.
 */
export async function openSelectedRowsMenu(
  root: HTMLElement,
  titles: readonly string[],
  select: RowSelector = selectListRows
): Promise<HTMLElement> {
  const ids: string[] = [];
  for (const title of titles) {
    ids.push(await rowIdByTitle(root, title));
  }
  await select(root, ids);
  await rightClickRow(listRow(root, ids[0] ?? ""));
  return await within(root.ownerDocument.body).findByRole("menu");
}

/** Each of `names` is a visible item of `menu`. */
export async function expectMenuItems(
  menu: HTMLElement,
  names: readonly string[]
) {
  for (const name of names) {
    await expect(
      await within(menu).findByRole("menuitem", { name })
    ).toBeVisible();
  }
}

async function rowIdByTitle(root: HTMLElement, title: string) {
  const titles = await within(root).findAllByText(
    title,
    {},
    { timeout: 10_000 }
  );
  const id = titles
    .map(
      (node) =>
        node.closest<HTMLElement>("[data-grid-row-id]")?.dataset.gridRowId
    )
    .find((candidate) => candidate !== undefined);
  if (id === undefined) {
    throw new Error(`Expected a grid row titled ${title}`);
  }
  return id;
}

function listRow(root: HTMLElement, id: string) {
  const row = root.querySelector<HTMLElement>(`[data-grid-row-id="${id}"]`);
  if (!row) {
    throw new Error(`Expected grid row ${id}`);
  }
  return row;
}

/**
 * Ticks each row's own selection checkbox, which is how a row of the Documents
 * table inside an ARIA table (My Tasks) is selected.
 */
export async function selectRowsByCheckbox(
  root: HTMLElement,
  rowIds: readonly string[]
) {
  for (const id of rowIds) {
    await userEvent.click(within(listRow(root, id)).getByRole("checkbox"));
    await waitFor(() =>
      expect(listRow(root, id)).toHaveAttribute("data-state", "selected")
    );
  }
}

type RowSelector = (
  root: HTMLElement,
  rowIds: readonly string[]
) => Promise<void>;
