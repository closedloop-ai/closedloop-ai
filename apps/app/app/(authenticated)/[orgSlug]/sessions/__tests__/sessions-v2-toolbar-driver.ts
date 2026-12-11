import "@repo/app/agents/components/sessions/__tests__/sessions-toolbar-mount-harness";
import { SESSIONS_EXPORT_CSV_LABEL } from "@repo/app/agents/components/sessions/sessions-options-menu";
import { TABLE_FILTER_DEFAULT_LABELS } from "@repo/design-system/components/ui/table-filters";
import { fireEvent, screen, within } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";

export const SESSIONS_FILTER_BUTTON = "Filters";
export const SESSIONS_OPTIONS_BUTTON = "Options";

type User = ReturnType<typeof userEvent.setup>;

const MAX_MENU_LAYERS = 4;

const RADIX_SUB_CONTENT_SLOT = "dropdown-menu-sub-content";

function facetRowName(group: string): RegExp {
  return new RegExp(`^${group}\\d*$`);
}

/**
 * Opens the Filter popover and its Add filter menu, leaving both open for the
 * caller.
 */
export async function openSessionsFilterPopover(user: User): Promise<void> {
  // The Filters panel is a dialog rather than a menu, so `closeSessionsMenus`
  // leaves it open between gestures, and a second click on its button closes it.
  if (screen.queryByRole("dialog", { name: SESSIONS_FILTER_BUTTON }) === null) {
    await user.click(
      screen.getByRole("button", { name: SESSIONS_FILTER_BUTTON })
    );
  }
  // ISS-14519: field filters sit under the Filter panel's Add filter menu.
  await user.click(
    within(
      screen.getByRole("dialog", { name: SESSIONS_FILTER_BUTTON })
    ).getByRole("button", { name: TABLE_FILTER_DEFAULT_LABELS.addFilter })
  );
}

export async function closeSessionsMenus(user: User): Promise<void> {
  for (let layer = 0; layer < MAX_MENU_LAYERS; layer++) {
    if (screen.queryAllByRole("menu").length === 0) {
      return;
    }
    await user.keyboard("{Escape}");
  }
}

export async function openSessionsFacetSubmenu(
  user: User,
  group: string
): Promise<HTMLElement> {
  await openSessionsFilterPopover(user);
  const row = screen.getByRole("menuitem", { name: facetRowName(group) });
  fireEvent.keyDown(row, { key: "ArrowRight" });

  const submenu = (await screen.findAllByRole("menu")).find((menu) =>
    menu.matches(`[data-slot="${RADIX_SUB_CONTENT_SLOT}"]`)
  );
  if (submenu === undefined) {
    throw new Error(`the ${group} facet submenu did not open`);
  }
  return submenu;
}

export async function sessionsFacetOptionNames(
  user: User,
  group: string
): Promise<string[]> {
  const submenu = await openSessionsFacetSubmenu(user, group);
  const names = within(submenu)
    .queryAllByRole("menuitem")
    .map((option) => option.textContent?.trim() ?? "");

  await closeSessionsMenus(user);
  return names;
}

export function sessionsFacetOptionRow(
  submenu: HTMLElement,
  optionName: string | RegExp
): HTMLElement {
  return within(submenu).getByRole("menuitem", { name: optionName });
}

export async function toggleSessionsFacetOption(
  user: User,
  group: string,
  optionName: string | RegExp
): Promise<void> {
  const submenu = await openSessionsFacetSubmenu(user, group);
  await user.click(within(submenu).getByRole("menuitem", { name: optionName }));

  await closeSessionsMenus(user);
}

export async function openSessionsOptionsMenu(
  user: User
): Promise<HTMLElement> {
  await closeSessionsMenus(user);
  await user.click(
    screen.getByRole("button", { name: SESSIONS_OPTIONS_BUTTON })
  );
  return screen.getByRole("menu");
}

export function sessionsExportRow(menu: HTMLElement): HTMLElement | null {
  return within(menu).queryByRole("menuitem", {
    name: SESSIONS_EXPORT_CSV_LABEL,
  });
}

export function sessionsChipRemoveName(chipLabel: string): string {
  return `Remove ${chipLabel} filter`;
}

export const SESSIONS_OWNER_FACET_USER_ID = "user-e2e";
const SESSIONS_OWNER_FACET_USER_NAME = "Ada Lovelace";
const SESSIONS_OWNER_FACET_SESSION_COUNT = 3;

export const SESSIONS_OWNER_FACET_OPTION_NAME = `${SESSIONS_OWNER_FACET_USER_NAME}${SESSIONS_OWNER_FACET_SESSION_COUNT}`;

export function sessionsOwnerFacetUsageEntry() {
  return {
    userId: SESSIONS_OWNER_FACET_USER_ID,
    userName: SESSIONS_OWNER_FACET_USER_NAME,
    userEmail: "ada@example.com",
    sessionCount: SESSIONS_OWNER_FACET_SESSION_COUNT,
  };
}
