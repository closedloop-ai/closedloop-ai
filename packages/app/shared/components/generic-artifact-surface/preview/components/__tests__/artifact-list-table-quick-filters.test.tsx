// @vitest-environment jsdom

import { TABLE_FILTER_DEFAULT_LABELS } from "@repo/design-system/components/ui/filter-popover";
import { describe, expect, it } from "vitest";
import { genericArtifacts } from "../../fixtures";
import {
  type ArtifactFilters,
  buildFilterController,
  buildFilterViewModel,
  clearFilterCategory,
  initialArtifactFilters,
} from "../artifact-list-model";
import { artifactSavedViewRecordSchema } from "../artifact-saved-views";
import { createStateSetter } from "./support/state-setter";

const CURRENT_USER = { id: "user-1", name: "Rae Reader" };

describe("tableQuickFilters (ISS-13096)", () => {
  it("TQ-1 the opted-in menu shows hide-completed under the table filter menu's own words", () => {
    const viewModel = buildFilterViewModel(
      genericArtifacts,
      CURRENT_USER,
      true
    );

    expect(viewModel.hideCompletedToggle).toBe(false);
    expect(viewModel.labels?.assignToMe).toBe(
      TABLE_FILTER_DEFAULT_LABELS.assignToMe
    );
    expect(viewModel.labels?.favoritesOnly).toBe(
      TABLE_FILTER_DEFAULT_LABELS.favoritesOnly
    );
  });

  it("TQ-2 a list that does not opt in keeps its own quick toggles", () => {
    const viewModel = buildFilterViewModel(genericArtifacts, CURRENT_USER);

    expect(viewModel.hideCompletedToggle).toBe(true);
    expect(viewModel.labels?.assignToMe).not.toBe(
      TABLE_FILTER_DEFAULT_LABELS.assignToMe
    );
    expect(viewModel.labels?.favoritesOnly).not.toBe(
      TABLE_FILTER_DEFAULT_LABELS.favoritesOnly
    );
  });

  it("TQ-3 the toggle writes hideCompleted and its chip carries the menu's words", () => {
    const state = createStateSetter<ArtifactFilters>(initialArtifactFilters);
    buildFilterController(
      state.current(),
      state.set,
      true
    ).toggleHideCompletedItems();

    expect(state.current().hideCompleted).toBe(true);
    const controller = buildFilterController(
      { ...state.current(), mineOnly: true, favoritesOnly: true },
      state.set,
      true
    );
    expect(controller.filters.hideCompletedItems).toBe(true);
    expect(controller.activeChips).toEqual([
      { category: "assignee", label: TABLE_FILTER_DEFAULT_LABELS.assignToMe },
      {
        category: "hideCompleted",
        label: TABLE_FILTER_DEFAULT_LABELS.hideCompletedItems,
      },
      {
        category: "favorites",
        label: TABLE_FILTER_DEFAULT_LABELS.favoritesOnly,
      },
    ]);
  });

  it("TQ-4 removing the hide-completed chip clears only that filter", () => {
    expect(
      clearFilterCategory(
        { ...initialArtifactFilters, favoritesOnly: true, hideCompleted: true },
        "hideCompleted"
      )
    ).toEqual({
      ...initialArtifactFilters,
      favoritesOnly: true,
      hideCompleted: false,
    });
  });

  it("TQ-5 a saved view written before hideCompleted existed still parses", () => {
    const record = {
      id: "older",
      name: "Older view",
      scope: "personal",
      state: {
        columnIds: ["status"],
        metricKeys: [],
        filters: {
          favoritesOnly: false,
          kinds: [],
          mineOnly: false,
          owners: [],
          statuses: [],
          tags: [],
          updatedPreset: null,
        },
        groupBy: "none",
        groupOrder: "asc",
        layout: "list",
        secondaryGroupBy: "none",
        secondaryGroupOrder: "asc",
        showEmptyGroups: true,
        showEmptySubgroups: true,
        sortActive: false,
        sortBy: "name",
        sortDir: "asc",
      },
    };

    const parsed = artifactSavedViewRecordSchema.safeParse(record);
    const withHideCompleted = artifactSavedViewRecordSchema.safeParse({
      ...record,
      state: {
        ...record.state,
        filters: { ...record.state.filters, hideCompleted: true },
      },
    });

    expect(parsed.success).toBe(true);
    expect(withHideCompleted.data?.state.filters.hideCompleted).toBe(true);
  });
});
