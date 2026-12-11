import { FilterPopover } from "@closedloop-ai/design-system/components/ui/filter-popover";
import { RangeSubmenu } from "@closedloop-ai/design-system/components/ui/filter-range-submenu";
import { STATUS_LABELS } from "@closedloop-ai/design-system/components/ui/status-icon";
import type {
  FilterMenuGroup,
  TableFilterOption,
  TableFiltersController,
  TableFiltersViewModel,
} from "@closedloop-ai/design-system/components/ui/table-filters";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  builtInViewModel,
  facetViewModel,
  NOOP_CONTROLLER,
  openFacet,
  openFilterMenu,
  repositoryFacet,
} from "./fixtures/filter-popover-fixtures";

const EXTRA_OPTION_NAME = /^cohort-extra/;
const CORE_OPTION_NAME = /^cohort-core/;
const LATE_OPTION_NAME = /^cohort-late/;
const CANONICAL_OPTION_NAME = /^Canonical open/;

const CORE_OPTION: TableFilterOption = {
  id: "acme/cohort-core",
  label: "cohort-core",
  count: 100,
};
const EXTRA_OPTION: TableFilterOption = {
  id: "acme/cohort-extra",
  label: "cohort-extra",
  count: 1,
};
const LATE_OPTION: TableFilterOption = {
  id: "acme/cohort-late",
  label: "cohort-late",
  count: 3,
};
const CONTENT_OPTION: TableFilterOption = {
  id: "canonical-open",
  label: "Legacy open",
  content: <span>Canonical open</span>,
  count: 2,
};

const BUSIER_EXTRA_OPTION: TableFilterOption = { ...EXTRA_OPTION, count: 7 };

const EMPTY_FACET_LABEL = "No repositories to filter by";

const CORE_MEMBER: TableFilterOption = {
  id: "member-core",
  label: "member-core",
  count: 4,
};
const EXTRA_MEMBER: TableFilterOption = {
  id: "member-extra",
  label: "member-extra",
  count: 2,
};
const MEMBER_NAME = /^member-extra/;
const OWNER_FACET_NAME = /^Owner/;

describe("FilterPopover range-submenu adapter", () => {
  it("preserves a host's scoped range Escape without changing other menus", async () => {
    render(
      <FilterPopover
        controller={NOOP_CONTROLLER}
        renderRangeSubmenu={(group, clearLabel) => (
          <RangeSubmenu clearLabel={clearLabel} group={group} />
        )}
        viewModel={builtInViewModel({
          facetGroups: [
            { id: "cost", kind: "range", label: "Cost", onChange: vi.fn() },
          ],
        })}
      />
    );

    openFacet("Cost");
    expect(await screen.findByLabelText("Min")).toBeInTheDocument();
    fireEvent.keyDown(screen.getByLabelText("Min"), { key: "Escape" });

    await waitFor(() => expect(screen.queryByLabelText("Min")).toBeNull());
    const trigger = screen.getByRole("menuitem", { name: "Cost" });
    expect(trigger).toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
    expect(screen.getAllByRole("menu")).toHaveLength(1);
  });
});

const CORE_TAG: TableFilterOption = {
  id: "tag-core",
  label: "tag-core",
  count: 4,
};
const EXTRA_TAG: TableFilterOption = {
  id: "tag-extra",
  label: "tag-extra",
  count: 2,
};
const TAG_NAME = /^tag-extra/;

function popover(
  options: TableFilterOption[],
  onToggle: (value: string) => void,
  emptyLabel?: string
) {
  return (
    <FilterPopover
      controller={NOOP_CONTROLLER}
      viewModel={facetViewModel(options, onToggle, emptyLabel)}
    />
  );
}

function builtInPopover(
  viewModel: Partial<TableFiltersViewModel>,
  controller: TableFiltersController
) {
  return (
    <FilterPopover
      controller={controller}
      viewModel={builtInViewModel(viewModel)}
    />
  );
}

function openRepositoryFacet(): void {
  openFacet("Repository");
}

function rowText(name: RegExp): string {
  return screen.getByRole("menuitem", { name }).textContent ?? "";
}

function closeOpenFacet(): void {
  const menus = screen.getAllByRole("menu");
  const submenu = menus.at(-1);
  if (!submenu) {
    throw new Error("No open menu to close");
  }
  fireEvent.keyDown(submenu, { key: "Escape" });
}

describe("FilterPopover option stability while a facet submenu is open", () => {
  it("renders an option's atomic content branch", () => {
    const renderPopover = popover;
    render(renderPopover([CONTENT_OPTION], vi.fn()));
    openRepositoryFacet();

    expect(
      screen.getByRole("menuitem", { name: CANONICAL_OPTION_NAME })
    ).toBeInTheDocument();
    expect(screen.queryByText(CONTENT_OPTION.label)).not.toBeInTheDocument();
  });

  it("keeps a rendered option clickable after the live list drops it", {
    timeout: 30_000,
  }, () => {
    const onToggle = vi.fn();
    const { rerender } = render(popover([CORE_OPTION, EXTRA_OPTION], onToggle));
    openRepositoryFacet();
    const option = screen.getByRole("menuitem", { name: EXTRA_OPTION_NAME });

    rerender(popover([CORE_OPTION], onToggle));

    expect(option.isConnected).toBe(true);
    expect(screen.getByRole("menuitem", { name: EXTRA_OPTION_NAME })).toBe(
      option
    );
    fireEvent.click(option);
    expect(onToggle).toHaveBeenCalledWith(EXTRA_OPTION.id);
  });

  it("appends an option that arrives mid-open instead of reordering the rows", {
    timeout: 30_000,
  }, () => {
    const onToggle = vi.fn();
    const { rerender } = render(popover([CORE_OPTION, EXTRA_OPTION], onToggle));
    openRepositoryFacet();

    rerender(popover([LATE_OPTION, CORE_OPTION, EXTRA_OPTION], onToggle));

    const names = screen
      .getAllByRole("menuitem")
      .map((item) => item.textContent ?? "");
    expect(names.filter((name) => CORE_OPTION_NAME.test(name))).toHaveLength(1);
    expect(
      names.indexOf(names.find((n) => LATE_OPTION_NAME.test(n)) ?? "")
    ).toBe(names.length - 1);
  });

  it("keeps an option that arrived mid-open and then left", {
    timeout: 30_000,
  }, () => {
    const onToggle = vi.fn();
    const { rerender } = render(popover([CORE_OPTION], onToggle));
    openRepositoryFacet();

    rerender(popover([CORE_OPTION, LATE_OPTION], onToggle));
    const late = screen.getByRole("menuitem", { name: LATE_OPTION_NAME });
    rerender(popover([CORE_OPTION], onToggle));

    expect(late.isConnected).toBe(true);
    fireEvent.click(late);
    expect(onToggle).toHaveBeenCalledWith(LATE_OPTION.id);
  });

  it("re-reads the live list on the next open", { timeout: 30_000 }, () => {
    const onToggle = vi.fn();
    const { rerender } = render(popover([CORE_OPTION, EXTRA_OPTION], onToggle));
    openRepositoryFacet();
    rerender(popover([CORE_OPTION], onToggle));
    closeOpenFacet();

    openRepositoryFacet();

    expect(
      screen.queryByRole("menuitem", { name: EXTRA_OPTION_NAME })
    ).toBeNull();
  });

  it("refreshes a held row from the live list while its option is present", {
    timeout: 30_000,
  }, () => {
    const onToggle = vi.fn();
    const { rerender } = render(popover([CORE_OPTION, EXTRA_OPTION], onToggle));
    openRepositoryFacet();
    const row = screen.getByRole("menuitem", { name: EXTRA_OPTION_NAME });
    expect(rowText(EXTRA_OPTION_NAME)).toBe("cohort-extra1");

    rerender(popover([CORE_OPTION, BUSIER_EXTRA_OPTION], onToggle));

    expect(rowText(EXTRA_OPTION_NAME)).toBe("cohort-extra7");
    expect(screen.getByRole("menuitem", { name: EXTRA_OPTION_NAME })).toBe(row);
  });

  it("falls back to a held row's last-seen values, not its first-seen ones", {
    timeout: 30_000,
  }, () => {
    const onToggle = vi.fn();
    const { rerender } = render(popover([CORE_OPTION, EXTRA_OPTION], onToggle));
    openRepositoryFacet();
    rerender(popover([CORE_OPTION, BUSIER_EXTRA_OPTION], onToggle));

    rerender(popover([CORE_OPTION], onToggle));

    expect(rowText(EXTRA_OPTION_NAME)).toBe("cohort-extra7");
  });
});

describe("FilterPopover submenu survival when the menu moves under the pointer", () => {
  it("keeps the facet submenu open when Radix bounces focus to the parent menu", {
    timeout: 30_000,
  }, () => {
    render(popover([CORE_OPTION, EXTRA_OPTION], vi.fn()));
    openRepositoryFacet();
    const row = screen.getByRole("menuitem", { name: CORE_OPTION_NAME });

    leaveSubTriggerWithoutMovingOn("Repository");

    expect(row.isConnected).toBe(true);
  });

  it("still closes the submenu when the pointer moves to another facet", {
    timeout: 30_000,
  }, () => {
    render(
      <FilterPopover
        controller={NOOP_CONTROLLER}
        viewModel={{
          teamMembers: [],
          statusOptions: [],
          priorityOptions: [],
          hideQuickToggles: true,
          facetGroups: [
            repositoryFacet([CORE_OPTION, EXTRA_OPTION], vi.fn()),
            OTHER_FACET,
          ],
        }}
      />
    );
    openRepositoryFacet();
    const row = screen.getByRole("menuitem", { name: CORE_OPTION_NAME });

    fireEvent.pointerMove(
      screen.getByRole("menuitem", { name: OWNER_FACET_NAME }),
      {
        pointerType: "mouse",
      }
    );

    expect(row.isConnected).toBe(false);
  });
});

describe("FilterPopover empty facet while a submenu is open", () => {
  it("renders the empty row for a facet with no options", {
    timeout: 30_000,
  }, () => {
    render(popover([], vi.fn(), EMPTY_FACET_LABEL));

    openRepositoryFacet();

    expect(
      screen.getByRole("menuitem", { name: EMPTY_FACET_LABEL })
    ).toBeTruthy();
  });

  it("returns to the empty row when the facet empties while open", {
    timeout: 30_000,
  }, () => {
    const { rerender } = render(
      popover([CORE_OPTION, EXTRA_OPTION], vi.fn(), EMPTY_FACET_LABEL)
    );
    openRepositoryFacet();
    expect(
      screen.queryByRole("menuitem", { name: EMPTY_FACET_LABEL })
    ).toBeNull();

    rerender(popover([], vi.fn(), EMPTY_FACET_LABEL));

    expect(
      screen.getByRole("menuitem", { name: EMPTY_FACET_LABEL })
    ).toBeTruthy();
    expect(
      screen.queryByRole("menuitem", { name: EXTRA_OPTION_NAME })
    ).toBeNull();
  });
});

describe("FilterPopover built-in submenu stability", () => {
  it("names the Status submenu once", () => {
    const renderPopover = builtInPopover;
    render(renderPopover({}, NOOP_CONTROLLER));
    openFilterMenu();

    expect(
      screen.getByRole("menuitem", { name: "Status" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("img", { name: STATUS_LABELS.decorative })
    ).toBeNull();
  });

  it("keeps a rendered assignee clickable after the live list drops it", {
    timeout: 30_000,
  }, () => {
    const toggleAssignee = vi.fn();
    const controller = { ...NOOP_CONTROLLER, toggleAssignee };
    const { rerender } = render(
      builtInPopover({ teamMembers: [CORE_MEMBER, EXTRA_MEMBER] }, controller)
    );
    openFacet("Assignee");
    const row = screen.getByRole("menuitem", { name: MEMBER_NAME });

    rerender(builtInPopover({ teamMembers: [CORE_MEMBER] }, controller));

    expect(row.isConnected).toBe(true);
    fireEvent.click(row);
    expect(toggleAssignee).toHaveBeenCalledWith(EXTRA_MEMBER.id);
  });

  it("keeps a rendered tag clickable after the live list drops it", {
    timeout: 30_000,
  }, () => {
    const toggleTag = vi.fn();
    const controller = { ...NOOP_CONTROLLER, toggleTag };
    const { rerender } = render(
      builtInPopover({ tagOptions: [CORE_TAG, EXTRA_TAG] }, controller)
    );
    openFacet("Tags");
    const row = screen.getByRole("menuitem", { name: TAG_NAME });

    rerender(builtInPopover({ tagOptions: [CORE_TAG] }, controller));

    expect(row.isConnected).toBe(true);
    fireEvent.click(row);
    expect(toggleTag).toHaveBeenCalledWith(EXTRA_TAG.id);
  });
});

function leaveSubTriggerWithoutMovingOn(name: string | RegExp): void {
  fireEvent.pointerLeave(screen.getByRole("menuitem", { name }), {
    pointerType: "mouse",
  });
}

const OTHER_FACET: FilterMenuGroup = {
  id: "owner",
  label: "Owner",
  options: [CORE_MEMBER],
  selectedValues: [],
  onToggle: () => undefined,
};
