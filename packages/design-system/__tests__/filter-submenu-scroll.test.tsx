import { FilterPopover } from "@closedloop-ai/design-system/components/ui/filter-popover";
import type {
  FilterMenuGroup,
  TableFiltersViewModel,
} from "@closedloop-ai/design-system/components/ui/table-filters";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  builtInViewModel,
  DEFAULT_SEARCH_PLACEHOLDER,
  NOOP_CONTROLLER,
  openFilterFieldFacet,
  TAG_A,
  TAGS_TRIGGER,
} from "./fixtures/filter-popover-fixtures";

/**
 * ISS-13758: jsdom does no layout, so this pins the two halves the browser
 * needs to bound and scroll a long submenu: Radix publishing the available
 * height on the submenu, and the submenu's classes consuming it.
 */

const AVAILABLE_HEIGHT_VAR = "--radix-dropdown-menu-content-available-height";
const PROJECT_TRIGGER = /^Project/;

const PROJECT_GROUP: FilterMenuGroup = {
  id: "project",
  kind: "options",
  label: "Project",
  options: [{ id: "pro-1", label: "Alpha" }],
  selectedValues: [],
  onToggle: vi.fn(),
};

const CASES: {
  name: string;
  trigger: RegExp;
  viewModel: TableFiltersViewModel;
}[] = [
  {
    name: "the built-in Tags submenu",
    trigger: TAGS_TRIGGER,
    viewModel: builtInViewModel({ tagOptions: [TAG_A] }),
  },
  {
    name: "a host facet submenu such as Project",
    trigger: PROJECT_TRIGGER,
    viewModel: builtInViewModel({ facetGroups: [PROJECT_GROUP] }),
  },
];

describe("filter submenus are bounded to the viewport and scroll", () => {
  it.each(CASES)("bounds $name", ({ trigger, viewModel }) => {
    render(
      <FilterPopover controller={NOOP_CONTROLLER} viewModel={viewModel} />
    );
    openFilterFieldFacet(trigger);

    const submenu = document.querySelector<HTMLElement>(
      '[data-slot="dropdown-menu-sub-content"]'
    );
    expect(submenu).not.toBeNull();
    expect(submenu?.style.getPropertyValue(AVAILABLE_HEIGHT_VAR)).not.toBe("");
    expect(submenu?.classList).toContain(`max-h-(${AVAILABLE_HEIGHT_VAR})`);
    expect(submenu?.classList).toContain("overflow-y-auto");
    expect(submenu?.classList).not.toContain("overflow-hidden");
  });

  it("keeps the submenu search pinned while its options scroll", () => {
    render(
      <FilterPopover
        controller={NOOP_CONTROLLER}
        viewModel={builtInViewModel({ facetGroups: [PROJECT_GROUP] })}
      />
    );
    openFilterFieldFacet(PROJECT_TRIGGER);

    const pinned = screen
      .getByRole("textbox", { name: DEFAULT_SEARCH_PLACEHOLDER })
      .closest(".sticky");
    expect(pinned?.parentElement?.dataset.slot).toBe(
      "dropdown-menu-sub-content"
    );
    expect(pinned?.classList).toContain("bg-popover");
  });
});
