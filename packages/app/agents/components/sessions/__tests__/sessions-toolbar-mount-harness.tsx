import "../../../../../typescript-config/vitest-jsdom-setup";
import { GRID_TABLE_TOOLBAR_EXPANDED_SLOT } from "@repo/design-system/components/ui/grid-table-toolbar";
import { within } from "@testing-library/react";
import type { ReactNode } from "react";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";

export function SessionsToolbarMountHarness({
  children,
  enabledFlags = [],
}: {
  children: ReactNode;
  enabledFlags?: readonly string[];
}) {
  return (
    <AppCoreStoryProviders enabledFlags={enabledFlags}>
      {children}
    </AppCoreStoryProviders>
  );
}

export const SESSIONS_TOOLBAR_FILTER_BUTTON = "Filters";
export const SESSIONS_TOOLBAR_VIEW_BUTTON = "View";
export const SESSIONS_TOOLBAR_OPTIONS_BUTTON = "Options";

export const SESSIONS_TOOLBAR_FACET_GROUPS = [
  "Status",
  "Owner",
  "Autonomy",
  "Harness",
  "Model",
  "Cost",
  "Repository",
] as const;

export const SESSIONS_TOOLBAR_COLUMN_LABEL = "Repository";

export const SESSIONS_TOOLBAR_SUMMARY_CARD_LABELS = [
  "Sessions",
  "Total tokens",
  "Total estimated cost",
  "Estimated session cost",
  "PRs Shipped",
  "LOC / $",
] as const;

export function sessionsToolbarOptionsRow(
  menu: HTMLElement,
  label: string
): HTMLElement {
  return within(menu).getByRole("menuitem", { name: label });
}

export function expandedToolbar() {
  const slot = document.querySelector(
    `[data-slot="${GRID_TABLE_TOOLBAR_EXPANDED_SLOT}"]`
  );
  if (!(slot instanceof HTMLElement)) {
    throw new Error("the expanded toolbar slot did not render");
  }
  return within(slot);
}
