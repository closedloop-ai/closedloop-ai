import { Priority } from "@repo/api/src/types/common";
import {
  TableDateFilterField,
  TableDatePreset,
} from "@repo/design-system/components/ui/filter-popover";
import { describe, expect, it } from "vitest";
import {
  ADA,
  GRACE,
  makeProjectSummaryRow,
} from "../../__tests__/project-summary-row-fixtures";
import {
  PROJECT_FILTERS_FIELD,
  ProjectFilterRouteParam,
  parseProjectFilterParams,
  pruneProjectFilters,
  writeProjectFilterParams,
} from "../project-filter-state";
import {
  INITIAL_PROJECT_FILTERS,
  NO_PRIORITY_GROUP_KEY,
  ProjectProgressFilter,
  type ProjectSummaryFilters,
} from "../project-summary-view";

const SELECTION: ProjectSummaryFilters = {
  ...INITIAL_PROJECT_FILTERS,
  assigneeIds: [ADA.id, GRACE.id],
  date: {
    field: TableDateFilterField.UpdatedAt,
    preset: TableDatePreset.Last7d,
  },
  priorities: [Priority.Urgent, NO_PRIORITY_GROUP_KEY],
  statuses: [ProjectProgressFilter.InProgress],
};

describe("project filter route params (ISS-13982)", () => {
  it("round-trips a selection through the query string", () => {
    const params = new URLSearchParams();
    writeProjectFilterParams(params, SELECTION);
    expect(
      parseProjectFilterParams(new URLSearchParams(params.toString()))
    ).toEqual(SELECTION);
  });

  it("leaves params it does not own alone and removes its own when cleared", () => {
    const params = new URLSearchParams("layout=board");
    writeProjectFilterParams(params, SELECTION);
    writeProjectFilterParams(params, INITIAL_PROJECT_FILTERS);
    expect(params.toString()).toBe("layout=board");
  });

  it("answers null for a URL that names none of its params", () => {
    expect(parseProjectFilterParams(new URLSearchParams("layout=board"))).toBe(
      null
    );
  });

  it("drops an unreadable value and keeps the rest of the link", () => {
    const params = new URLSearchParams();
    params.append(ProjectFilterRouteParam.Priorities, "NOT_A_PRIORITY");
    params.append(ProjectFilterRouteParam.Priorities, Priority.High);
    params.append(ProjectFilterRouteParam.Progress, "HALF_DONE");
    params.append(ProjectFilterRouteParam.Updated, "LAST_DECADE");
    params.append(ProjectFilterRouteParam.Owners, ADA.id);
    expect(parseProjectFilterParams(params)).toEqual({
      ...INITIAL_PROJECT_FILTERS,
      assigneeIds: [ADA.id],
      priorities: [Priority.High],
    });
  });

  it("keeps an owner whose key holds a comma as one value", () => {
    const params = new URLSearchParams();
    writeProjectFilterParams(params, {
      ...INITIAL_PROJECT_FILTERS,
      assigneeIds: ["Lovelace, Ada"],
    });
    expect(parseProjectFilterParams(params)?.assigneeIds).toEqual([
      "Lovelace, Ada",
    ]);
  });
});

describe("PROJECT_FILTERS_FIELD reading back a stored selection", () => {
  it("reads back a stored selection, dates included", () => {
    const stored = JSON.parse(
      JSON.stringify({
        ...SELECTION,
        date: {
          endDate: new Date("2026-11-02T00:00:00.000Z"),
          field: TableDateFilterField.UpdatedAt,
          preset: TableDatePreset.Custom,
          startDate: new Date("2026-11-01T00:00:00.000Z"),
        },
      })
    );
    expect(PROJECT_FILTERS_FIELD.parse(stored)).toEqual({
      ...SELECTION,
      date: {
        endDate: new Date("2026-11-02T00:00:00.000Z"),
        field: TableDateFilterField.UpdatedAt,
        preset: TableDatePreset.Custom,
        startDate: new Date("2026-11-01T00:00:00.000Z"),
      },
    });
  });

  it("drops unreadable fields one by one instead of the whole selection", () => {
    expect(
      PROJECT_FILTERS_FIELD.parse({
        assigneeIds: "not-a-list",
        date: { field: "DUE_AT", preset: TableDatePreset.Last7d },
        priorities: [Priority.Low, 7],
        statuses: [ProjectProgressFilter.Complete, "HALF_DONE"],
      })
    ).toEqual({
      ...INITIAL_PROJECT_FILTERS,
      priorities: [Priority.Low],
      statuses: [ProjectProgressFilter.Complete],
    });
  });

  it("reads nothing back from a payload that is not an object", () => {
    expect(PROJECT_FILTERS_FIELD.parse("garbage")).toBeUndefined();
  });
});

describe("pruneProjectFilters", () => {
  const rows = [makeProjectSummaryRow({ id: "1", name: "Apollo", owner: ADA })];

  it("drops an owner no row has and keeps the other filters", () => {
    expect(pruneProjectFilters(SELECTION, rows)).toEqual({
      ...SELECTION,
      assigneeIds: [ADA.id],
    });
  });

  it("returns the same selection when nothing is dropped", () => {
    const selection = { ...SELECTION, assigneeIds: [ADA.id] };
    expect(pruneProjectFilters(selection, rows)).toBe(selection);
  });
});
