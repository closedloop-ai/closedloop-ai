import { FilterPopover } from "@closedloop-ai/design-system/components/ui/filter-popover";
import type { TableFilterOption } from "@closedloop-ai/design-system/components/ui/table-filters";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  builtInViewModel,
  facetViewModel,
  NOOP_CONTROLLER,
  openFacet,
  openQuickFilters,
} from "./fixtures/filter-popover-fixtures";
import { hoverAvatar } from "./support/avatar-hover";

afterEach(() => {
  vi.useRealTimers();
});

const AVATAR_ROW_NAME = /^AAda Lovelace12$/;
const COUNTED_ROW_NAME = /^icon-repo3$/;
const PLAIN_ROW_NAME = /^plain-repo$/;
const TAG_ROW_NAME = /^tag-colored5$/;
const ASSIGN_TO_ME_ROW_NAME = /^AAssigned to me$/;

const AVATAR_OPTION: TableFilterOption = {
  id: "acme/avatar-repo",
  label: "Ada Lovelace",
  avatarUrl: "https://example.test/ada.png",
  count: 12,
};

const COUNTED_OPTION: TableFilterOption = {
  id: "acme/icon-repo",
  label: "icon-repo",
  count: 3,
};

const PLAIN_OPTION: TableFilterOption = {
  id: "acme/plain-repo",
  label: "plain-repo",
};

const COLOR_TAG: TableFilterOption = {
  id: "tag-colored",
  label: "tag-colored",
  color: "#ff8800",
  count: 5,
};

const FACET_OPTIONS = [AVATAR_OPTION, COUNTED_OPTION, PLAIN_OPTION];

const CURRENT_USER = { id: "user-ada", name: "Ada Lovelace" };

describe("shared filter visuals render the champion option contract", () => {
  it("draws the avatar fallback and count for an option with an avatar", () => {
    renderFacetMenu(FilterPopover);

    expect(rowVisualMarkup(AVATAR_ROW_NAME)).toBe(AVATAR_ROW_MARKUP);
  });

  it("draws the label and count for an option without an avatar", () => {
    renderFacetMenu(FilterPopover);

    expect(rowVisualMarkup(COUNTED_ROW_NAME)).toBe(COUNTED_ROW_MARKUP);
  });

  it("draws no leading visual and no count for a bare option", () => {
    renderFacetMenu(FilterPopover);

    expect(rowVisualMarkup(PLAIN_ROW_NAME)).toBe(PLAIN_ROW_MARKUP);
  });

  it("draws the tag dot and count for a coloured tag", () => {
    renderTagMenu(FilterPopover);

    expect(rowVisualMarkup(TAG_ROW_NAME)).toBe(TAG_ROW_MARKUP);
  });

  it("initials the current user on the assigned-to-me row", () => {
    renderQuickToggles(FilterPopover);

    expect(assignToMeAvatarText()).toBe("A");
  });

  it("names the person when a pointer hovers an option avatar", () => {
    renderFacetMenu(FilterPopover);
    vi.useFakeTimers();

    hoverAvatar(optionAvatar(AVATAR_ROW_NAME));

    expect(screen.getByRole("tooltip")).toHaveTextContent(AVATAR_OPTION.label);
  });
});

const AVATAR_ROW_MARKUP =
  '<span data-slot="avatar" class="group/avatar relative flex shrink-0 rounded-full size-5" data-state="closed"><span data-slot="avatar-fallback" class="flex size-full items-center justify-center overflow-hidden rounded-[inherit] bg-avatar-placeholder font-medium text-avatar-placeholder-foreground group-data-[size=2xs]/avatar:text-[10px] group-data-[size=xs]/avatar:text-[12px] group-data-[size=sm]/avatar:text-[14px] group-data-[size=md]/avatar:text-[16px] group-data-[size=lg]/avatar:text-[18px] group-data-[size=xl]/avatar:text-[20px] group-data-[size=2xl]/avatar:text-[24px] text-[10px]"><span class="block [text-box:trim-both_cap_alphabetic]">A</span></span></span><span class="min-w-0 flex-1 truncate">Ada Lovelace</span><span class="text-muted-foreground text-xs">12</span>';

const COUNTED_ROW_MARKUP =
  '<span class="min-w-0 flex-1 truncate">icon-repo</span><span class="text-muted-foreground text-xs">3</span>';

const PLAIN_ROW_MARKUP =
  '<span class="min-w-0 flex-1 truncate">plain-repo</span>';

const TAG_ROW_MARKUP =
  '<div class="inline-flex min-w-0 items-center gap-2"><span aria-hidden="true" class="size-2.5 shrink-0 rounded-full border" style="background-color: rgb(255, 136, 0); border-color: rgb(255, 136, 0);"></span></div><span class="min-w-0 flex-1 truncate">tag-colored</span><span class="text-muted-foreground text-xs">5</span>';

function renderFacetMenu(Popover: typeof FilterPopover): void {
  render(
    <Popover
      controller={NOOP_CONTROLLER}
      viewModel={facetViewModel(FACET_OPTIONS, () => undefined)}
    />
  );
  openFacet("Repository");
}

function renderTagMenu(Popover: typeof FilterPopover): void {
  render(
    <Popover
      controller={NOOP_CONTROLLER}
      viewModel={builtInViewModel({ tagOptions: [COLOR_TAG] })}
    />
  );
  openFacet("Tags");
}

function rowVisualMarkup(name: RegExp): string {
  const row = screen.getByRole("menuitem", { name });
  return Array.from(row.children)
    .filter((child) => child.getAttribute("data-slot") !== "checkbox")
    .map((child) => child.outerHTML)
    .join("");
}

function renderQuickToggles(Popover: typeof FilterPopover): void {
  render(
    <Popover
      controller={NOOP_CONTROLLER}
      viewModel={builtInViewModel({
        currentUser: CURRENT_USER,
        hideQuickToggles: false,
      })}
    />
  );
  openQuickFilters();
}

function assignToMeAvatarMarkup(): string {
  const row =
    screen.queryByRole("menuitem", { name: ASSIGN_TO_ME_ROW_NAME }) ??
    screen.getByRole("button", { name: ASSIGN_TO_ME_ROW_NAME });
  const avatar = row.querySelector('[data-slot="avatar"]');
  if (!avatar) {
    throw new Error("The assigned-to-me row rendered no avatar");
  }
  return avatar.outerHTML;
}

function assignToMeAvatarText(): string {
  return assignToMeAvatarMarkup().replace(/<[^>]*>/g, "");
}

function optionAvatar(name: RegExp): Element {
  const avatar = screen
    .getByRole("menuitem", { name })
    .querySelector('[data-slot="avatar"]');
  if (!avatar) {
    throw new Error("The option row rendered no avatar");
  }
  return avatar;
}
