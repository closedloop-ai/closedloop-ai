import { screen, within } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";

type User = ReturnType<typeof userEvent.setup>;

const ADD_FILTER_LABEL = "Add filter";

export async function openSortPopover(
  user: User,
  trigger: string | RegExp
): Promise<void> {
  await user.click(screen.getByRole("button", { name: trigger }));
}

export async function chooseSortField(
  user: User,
  position: number,
  field: string | RegExp
): Promise<void> {
  await user.click(
    await screen.findByRole("combobox", { name: `Sort ${position} field` })
  );
  await user.click(await screen.findByRole("option", { name: field }));
}

export async function chooseSortDirection(
  user: User,
  position: number,
  direction: "Ascending" | "Descending"
): Promise<void> {
  await user.click(
    await screen.findByRole("combobox", { name: `Sort ${position} direction` })
  );
  await user.click(await screen.findByRole("option", { name: direction }));
}

export async function openFilterFields(
  user: User,
  trigger: string | RegExp
): Promise<void> {
  const [filter] = screen.getAllByRole("button", {
    hidden: true,
    name: trigger,
  });
  if (!filter) {
    throw new Error("No Filter trigger rendered");
  }
  if (filter.getAttribute("aria-expanded") !== "true") {
    await user.click(filter);
  }
  await user.click(
    await within(filterPanel(filter)).findByRole("button", {
      name: ADD_FILTER_LABEL,
    })
  );
}

function filterPanel(trigger: HTMLElement): HTMLElement {
  const panelId = trigger.getAttribute("aria-controls");
  const panel = panelId ? globalThis.document.getElementById(panelId) : null;
  if (!panel) {
    throw new Error("The Filter trigger controls no open panel");
  }
  return panel;
}
