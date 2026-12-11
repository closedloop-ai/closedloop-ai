import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { SESSION_STATUS_LABELS } from "@repo/api/src/types/session-status-display";
import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { describe, expect, it, vi } from "vitest";
import {
  SESSION_ROWS,
  SessionDateRange,
  type SessionRow,
} from "../stories/composites-v2/filtering-and-sorting-model/fixtures";
import {
  buildDemoGroups,
  buildFilterController,
  EMPTY_DEMO_QUICK_FILTERS,
  isWithinDateRange,
  metricValue,
  toggleSetMember,
} from "../stories/composites-v2/filtering-and-sorting-model/model";

const FIXTURE_ROW = SESSION_ROWS[0];
const NULL_MODEL_GROUP_KEY = "—";

function rowAt(updatedAt: string, overrides: Partial<SessionRow> = {}) {
  return { ...FIXTURE_ROW, updatedAt, ...overrides };
}

function grouping(
  primary: string | null,
  primaryOrder: TableGroupOrder,
  secondary: string | null = null,
  secondaryOrder: TableGroupOrder = TableGroupOrder.Ascending
): TableGroupingState {
  return {
    primary: {
      ...EMPTY_TABLE_GROUPING.primary,
      fieldId: primary,
      order: primaryOrder,
    },
    secondary: {
      ...EMPTY_TABLE_GROUPING.secondary,
      fieldId: secondary,
      order: secondaryOrder,
    },
  };
}

describe("isWithinDateRange", () => {
  it("rejects every row for a range value with no definition", () => {
    expect(isWithinDateRange(FIXTURE_ROW, "not-a-range")).toBe(false);
  });

  it("accepts any age for the unbounded range", () => {
    expect(
      isWithinDateRange(rowAt("2000-01-01T00:00:00.000Z"), SessionDateRange.All)
    ).toBe(true);
  });

  it("includes the exact 7-day boundary and excludes one millisecond older", () => {
    expect(
      isWithinDateRange(
        rowAt("2026-08-13T00:00:00.000Z"),
        SessionDateRange.Last7Days
      )
    ).toBe(true);
    expect(
      isWithinDateRange(
        rowAt("2026-08-12T23:59:59.999Z"),
        SessionDateRange.Last7Days
      )
    ).toBe(false);
  });
});

describe("metricValue", () => {
  const rows = [
    rowAt("2026-08-19T00:00:00.000Z", {
      cost: 1.5,
      status: SESSION_STATUS.ACTIVE,
    }),
    rowAt("2026-08-19T00:00:00.000Z", {
      cost: 2.25,
      status: SESSION_STATUS.ERROR,
    }),
    rowAt("2026-08-19T00:00:00.000Z", {
      cost: 0,
      status: SESSION_STATUS.ERROR,
    }),
  ];

  it.each([
    ["spend", "$3.75"],
    ["active", "1"],
    ["failures", "2"],
    ["sessions", "3"],
    ["anything-else", "3"],
  ])("computes %s as %s", (key, expected) => {
    expect(metricValue(key, rows)).toBe(expected);
  });
});

describe("buildDemoGroups", () => {
  it("returns no groups when no primary field is chosen", () => {
    expect(
      buildDemoGroups(SESSION_ROWS, grouping(null, TableGroupOrder.Ascending))
    ).toEqual([]);
  });

  it("buckets a null field value under the em-dash key", () => {
    const groups = buildDemoGroups(
      SESSION_ROWS,
      grouping("model", TableGroupOrder.Ascending)
    );
    const nullModelIds = SESSION_ROWS.filter((row) => row.model === null).map(
      (row) => row.id
    );
    const nullGroup = groups.find(
      (group) => group.key === NULL_MODEL_GROUP_KEY
    );
    expect(nullModelIds.length).toBeGreaterThan(0);
    expect(nullGroup?.label).toBe(NULL_MODEL_GROUP_KEY);
    expect(nullGroup?.items.map((row) => row.id)).toEqual(nullModelIds);
  });

  it("orders keys ascending, descending, or by first appearance", () => {
    const keysFor = (order: TableGroupOrder) =>
      buildDemoGroups(SESSION_ROWS, grouping("owner", order)).map(
        (group) => group.key
      );
    const firstSeen = [...new Set(SESSION_ROWS.map((row) => row.owner))];
    const ascending = [...firstSeen].sort((a, b) => a.localeCompare(b));
    expect(keysFor(TableGroupOrder.Ascending)).toEqual(ascending);
    expect(keysFor(TableGroupOrder.Descending)).toEqual(
      [...ascending].reverse()
    );
    expect(keysFor(TableGroupOrder.Custom)).toEqual(firstSeen);
  });

  it("nests status subgroups under each owner with canonical labels and member ids", () => {
    const groups = buildDemoGroups(
      SESSION_ROWS,
      grouping("owner", TableGroupOrder.Ascending, "status")
    );
    expect(
      groups.map((group) => ({
        key: group.key,
        label: group.label,
        subgroups: group.subgroups?.map((subgroup) => ({
          key: subgroup.key,
          label: subgroup.label,
          ids: subgroup.items.map((row) => row.id),
        })),
      }))
    ).toEqual([
      {
        key: "Ottilie Eastwick",
        label: "Ottilie Eastwick",
        subgroups: [
          {
            key: SESSION_STATUS.ACTIVE,
            label: SESSION_STATUS_LABELS[SESSION_STATUS.ACTIVE],
            ids: ["ses_7b91", "ses_7b40"],
          },
        ],
      },
      {
        key: "Marisol Ashgrove",
        label: "Marisol Ashgrove",
        subgroups: [
          {
            key: SESSION_STATUS.INACTIVE,
            label: SESSION_STATUS_LABELS[SESSION_STATUS.INACTIVE],
            ids: ["ses_7b58", "ses_7a98"],
          },
        ],
      },
      {
        key: "Pascoe Birchall",
        label: "Pascoe Birchall",
        subgroups: [
          {
            key: SESSION_STATUS.ERROR,
            label: SESSION_STATUS_LABELS[SESSION_STATUS.ERROR],
            ids: ["ses_7b74", "ses_7b12"],
          },
        ],
      },
    ]);
  });
});

describe("toggleSetMember", () => {
  it("adds an absent key and removes a present one without mutating input", () => {
    const current = new Set(["a"]);
    expect([...toggleSetMember(current, "b")]).toEqual(["a", "b"]);
    expect([...toggleSetMember(current, "a")]).toEqual([]);
    expect([...current]).toEqual(["a"]);
  });
});

describe("buildFilterController.clearCategoryFilter", () => {
  function setup() {
    const setOwners = vi.fn();
    const setStatuses = vi.fn();
    const controller = buildFilterController({
      onClearAll: vi.fn(),
      quickFilters: EMPTY_DEMO_QUICK_FILTERS,
      setOwners,
      setQuickFilters: vi.fn(),
      setStatuses,
      statuses: [SESSION_STATUS.ACTIVE],
    });
    return { controller, setOwners, setStatuses };
  }

  it("clears only statuses for the status category", () => {
    const { controller, setOwners, setStatuses } = setup();
    controller.clearCategoryFilter("status");
    expect(setStatuses).toHaveBeenCalledWith([]);
    expect(setOwners).not.toHaveBeenCalled();
  });

  it("clears only owners for the assignee category", () => {
    const { controller, setOwners, setStatuses } = setup();
    controller.clearCategoryFilter("assignee");
    expect(setOwners).toHaveBeenCalledWith([]);
    expect(setStatuses).not.toHaveBeenCalled();
  });

  it("ignores any other category", () => {
    const { controller, setOwners, setStatuses } = setup();
    controller.clearCategoryFilter("priority");
    expect(setOwners).not.toHaveBeenCalled();
    expect(setStatuses).not.toHaveBeenCalled();
  });
});
