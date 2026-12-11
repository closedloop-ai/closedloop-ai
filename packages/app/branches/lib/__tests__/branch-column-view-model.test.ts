import { BranchListSortKey } from "@repo/api/src/types/branch-list-contract";
import { Priority } from "@repo/api/src/types/common";
import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import {
  PRIORITY_LABEL_NONE,
  PRIORITY_LABEL_UNKNOWN,
  PRIORITY_LABELS,
} from "@repo/design-system/lib/priority-order";
import { describe, expect, it } from "vitest";
import {
  admitFilterableGroups,
  groupableColumnOptions,
  sortableColumnOptions,
} from "../../../shared/lib/column-view-model";
import { PRIORITY_COLUMN_LABEL } from "../../../shared/lib/priority-constants";
import { BRANCH_UNAVAILABLE_LABEL } from "../../components/branch-unavailable-value";
import {
  BRANCH_COLUMN_VIEW_MODEL,
  branchSortKeyForColumn,
  branchSortRules,
  groupBranchRows,
  groupUniversalBranchRows,
  resolveBranchSortColumnId,
} from "../branch-column-view-model";
import { BranchRowStatus } from "../branch-row";
import { branchRow } from "./branch-row-fixture";

const SORTABLE_COLUMN_IDS = [
  "name",
  "owner",
  "sessions",
  "changes",
  "status",
  "pr",
  "lastActivity",
  "repo",
  "priority",
];

const FILTERABLE_FACET_IDS = [
  "name",
  "owner",
  "changes",
  "status",
  "pullRequest",
  "lastActive",
  "repository",
  "tags",
  "priority",
];

const GROUP_OPTIONS = [
  { id: "owner", label: "Owner" },
  { id: "status", label: "Status" },
  { id: "repo", label: "Repository" },
  { id: "priority", label: PRIORITY_COLUMN_LABEL },
];

function grouping(
  primaryFieldId: string | null,
  order: TableGroupOrder = TableGroupOrder.Custom,
  secondaryFieldId: string | null = null
): TableGroupingState {
  return {
    primary: { fieldId: primaryFieldId, order, showEmptyGroups: false },
    secondary: {
      fieldId: secondaryFieldId,
      order: TableGroupOrder.Ascending,
      showEmptyGroups: false,
    },
  };
}

describe("the declared capabilities", () => {
  it("offers exactly the nine sortable columns", () => {
    expect(
      sortableColumnOptions(BRANCH_COLUMN_VIEW_MODEL).map((option) => option.id)
    ).toEqual(SORTABLE_COLUMN_IDS);
  });

  it("withholds sorting from the columns that have no ordering", () => {
    const sortable = new Set(
      sortableColumnOptions(BRANCH_COLUMN_VIEW_MODEL).map((option) => option.id)
    );

    expect(sortable.has("collaborators")).toBe(false);
    expect(sortable.has("tags")).toBe(false);
  });

  it("admits exactly the nine declared filter facets", () => {
    const declared = BRANCH_COLUMN_VIEW_MODEL.flatMap((column) =>
      column.isFilterable ? [column.filterFacetId] : []
    );

    expect(declared).toEqual(FILTERABLE_FACET_IDS);
  });

  it("withholds filtering from Linked sessions while keeping it sortable", () => {
    const sessions = BRANCH_COLUMN_VIEW_MODEL.find(
      (column) => column.id === "sessions"
    );

    expect(sessions?.isSortable).toBe(true);
    expect(sessions?.isFilterable).toBe(false);
  });

  it("admits the nine declared facets and refuses one no column declares", () => {
    const offered = [
      ...FILTERABLE_FACET_IDS.map((id) => ({ id })),
      { id: "sessions" },
    ];

    expect(
      admitFilterableGroups(BRANCH_COLUMN_VIEW_MODEL, offered).map(
        (group) => group.id
      )
    ).toEqual(FILTERABLE_FACET_IDS);
  });

  it("groups by the four declared dimensions and nothing else", () => {
    expect(groupableColumnOptions(BRANCH_COLUMN_VIEW_MODEL)).toEqual(
      GROUP_OPTIONS
    );
  });

  it("names the owner dimension with the owner column's header", () => {
    const owner = BRANCH_COLUMN_VIEW_MODEL.find(
      (column) => column.id === "owner"
    );

    expect(owner?.groupLabel).toBe(owner?.label);
  });

  it("maps every wire sort key to a column and back", () => {
    for (const sortKey of Object.values(BranchListSortKey)) {
      const columnId = resolveBranchSortColumnId(sortKey);

      expect(columnId, sortKey).not.toBeNull();
      expect(branchSortKeyForColumn(columnId as string)).toBe(sortKey);
    }
  });

  it("refuses a column this build does not order by", () => {
    expect(branchSortKeyForColumn("collaborators")).toBeNull();
    expect(branchSortKeyForColumn("constructor")).toBeNull();
    expect(resolveBranchSortColumnId("__proto__")).toBeNull();
  });
});

describe("branchSortRules", () => {
  it("reports the persisted ordering as the menu's single rule", () => {
    expect(branchSortRules(BranchListSortKey.Status, "asc")).toEqual([
      { direction: "asc", fieldId: "status" },
    ]);
  });

  it("ISS-13020 AC-3: reports no rule for the default ordering, which is not an active sort", () => {
    expect(branchSortRules(BranchListSortKey.LastActivity, "desc")).toEqual([]);
  });

  it("ISS-13020 AC-2: reports a rule for the default key in the other direction", () => {
    expect(branchSortRules(BranchListSortKey.LastActivity, "asc")).toEqual([
      { direction: "asc", fieldId: "lastActivity" },
    ]);
  });

  it("reports nothing for a sort key this build no longer offers", () => {
    expect(branchSortRules("retired-key", "desc")).toEqual([]);
  });
});

describe("groupBranchRows", () => {
  const ROWS = [
    branchRow({ id: "a", owner: "Alex", repo: "acme/web" }),
    branchRow({
      id: "b",
      owner: "Blake",
      repo: "acme/api",
      status: BranchRowStatus.Merged,
    }),
    branchRow({ id: "c", owner: "Alex", repo: "acme/api" }),
  ];

  it("partitions by Owner", () => {
    const bands = groupBranchRows(ROWS, grouping("owner"), ROWS);

    expect(bands.map((band) => band.label)).toEqual(["Alex", "Blake"]);
    expect(bands[0]?.items.map((row) => row.id)).toEqual(["a", "c"]);
    expect(bands[1]?.items.map((row) => row.id)).toEqual(["b"]);
  });

  it("partitions by Repository, on the short name the cell renders", () => {
    const bands = groupBranchRows(ROWS, grouping("repo"), ROWS);

    expect(bands.map((band) => band.label)).toEqual(["web", "api"]);
    expect(bands[1]?.items.map((row) => row.id)).toEqual(["b", "c"]);
  });

  it("partitions by Status, on the status LABEL", () => {
    const bands = groupBranchRows(ROWS, grouping("status"), ROWS);

    expect(bands.map((band) => band.label)).toEqual(["Open", "Merged"]);
    expect(bands[0]?.items.map((row) => row.id)).toEqual(["a", "c"]);
  });

  it("bands an unrecognized status rather than throwing on it", () => {
    const unrecognized = [
      branchRow({ id: "x", status: "peer-review" as BranchRowStatus }),
    ];
    const bands = groupBranchRows(
      unrecognized,
      grouping("status"),
      unrecognized
    );

    expect(bands.map((band) => band.label)).toEqual(["Unknown"]);
  });

  it("names the empty Owner and Repository bands as their cells do", () => {
    const empty = [branchRow({ id: "x", owner: "unattributed", repo: "—" })];

    expect(groupBranchRows(empty, grouping("owner"), empty)[0]?.label).toBe(
      "Unattributed"
    );
    expect(groupBranchRows(empty, grouping("repo"), empty)[0]?.label).toBe(
      "Unavailable"
    );
  });

  it("keeps repositories with a colliding short name in separate bands", () => {
    const colliding = [
      branchRow({ id: "a", repo: "acme/web" }),
      branchRow({ id: "b", repo: "other/web" }),
    ];
    const bands = groupBranchRows(colliding, grouping("repo"), colliding);

    expect(bands).toHaveLength(2);
    expect(bands.map((band) => band.label)).toEqual(["acme/web", "other/web"]);
  });

  it("keeps two owners sharing a display name in separate bands", () => {
    const namesakes = [
      branchRow({ id: "a", owner: "Alex Rivera", ownerKey: "u1" }),
      branchRow({ id: "b", owner: "Alex Rivera", ownerKey: "u2" }),
    ];
    const bands = groupBranchRows(namesakes, grouping("owner"), namesakes);

    expect(bands).toHaveLength(2);
    expect(bands.map((band) => band.key)).toEqual(["u1", "u2"]);
    expect(bands.every((band) => band.label === "Alex Rivera")).toBe(true);
  });

  it("orders bands by the requested band order", () => {
    expect(
      groupBranchRows(
        ROWS,
        grouping("owner", TableGroupOrder.Descending),
        ROWS
      ).map((band) => band.label)
    ).toEqual(["Blake", "Alex"]);
    expect(
      groupBranchRows(
        ROWS,
        grouping("repo", TableGroupOrder.Ascending),
        ROWS
      ).map((band) => band.label)
    ).toEqual(["api", "web"]);
  });

  it("nests a secondary dimension as subgroups", () => {
    const bands = groupBranchRows(
      ROWS,
      grouping("owner", TableGroupOrder.Custom, "repo"),
      ROWS
    );

    expect(bands[0]?.subgroups?.map((band) => band.label)).toEqual([
      "api",
      "web",
    ]);
  });

  describe("by Priority (ISS-13913)", () => {
    const PRIORITY_ROWS = [
      branchRow({ id: "omitted", repo: "acme/web" }),
      branchRow({ id: "low", priority: Priority.Low, repo: "acme/api" }),
      branchRow({ id: "unset", priority: null, repo: "acme/web" }),
      branchRow({
        id: "newer",
        priority: "CRITICAL" as Priority,
        repo: "acme/web",
      }),
      branchRow({ id: "high", priority: Priority.High, repo: "acme/web" }),
      branchRow({ id: "high-2", priority: Priority.High, repo: "acme/api" }),
    ];
    const ASCENDING_LABELS = [
      PRIORITY_LABELS.HIGH,
      PRIORITY_LABELS.LOW,
      PRIORITY_LABEL_UNKNOWN,
      PRIORITY_LABEL_NONE,
      BRANCH_UNAVAILABLE_LABEL,
    ];

    it("bands canonical values, unset, a newer peer's value and omitted, in rank order", () => {
      const bands = groupBranchRows(
        PRIORITY_ROWS,
        grouping("priority", TableGroupOrder.Ascending),
        PRIORITY_ROWS
      );

      expect(bands.map((band) => band.label)).toEqual(ASCENDING_LABELS);
      expect(bands[0]?.items.map((row) => row.id)).toEqual(["high", "high-2"]);
    });

    it("reverses the rank order when descending", () => {
      expect(
        groupBranchRows(
          PRIORITY_ROWS,
          grouping("priority", TableGroupOrder.Descending),
          PRIORITY_ROWS
        ).map((band) => band.label)
      ).toEqual([...ASCENDING_LABELS].reverse());
    });

    it("nests Priority under Repository", () => {
      const bands = groupBranchRows(
        PRIORITY_ROWS,
        grouping("repo", TableGroupOrder.Ascending, "priority"),
        PRIORITY_ROWS
      );

      expect(bands.map((band) => band.label)).toEqual(["api", "web"]);
      expect(bands[0]?.subgroups?.map((band) => band.label)).toEqual([
        PRIORITY_LABELS.HIGH,
        PRIORITY_LABELS.LOW,
      ]);
    });

    it("bands the same on the universal path the mounted list uses", () => {
      expect(
        groupUniversalBranchRows(
          PRIORITY_ROWS,
          grouping("priority", TableGroupOrder.Ascending),
          PRIORITY_ROWS
        ).map((band) => band.label)
      ).toEqual(ASCENDING_LABELS);
    });
  });

  it("renders a flat list when nothing is grouped", () => {
    expect(groupBranchRows(ROWS, EMPTY_TABLE_GROUPING, ROWS)).toEqual([]);
  });

  it("renders a flat list for a field this build does not group by", () => {
    expect(groupBranchRows(ROWS, grouping("changes"), ROWS)).toEqual([]);
    expect(groupBranchRows(ROWS, grouping("__proto__"), ROWS)).toEqual([]);
  });
});

describe("groupUniversalBranchRows", () => {
  it("uses preserved producer evidence for champion status bands", () => {
    const rows = [
      branchRow({
        id: "future",
        rawStatus: "awaiting-robot-review",
        status: BranchRowStatus.Draft,
      }),
      branchRow({ id: "draft", status: BranchRowStatus.Draft }),
    ];

    const bands = groupUniversalBranchRows(rows, grouping("status"), rows);

    expect(bands.map((band) => band.label)).toEqual(["Unknown", "Draft"]);
    expect(bands.map((band) => band.items[0]?.id)).toEqual(["future", "draft"]);
  });

  it("applies canonical status labels to secondary groups too", () => {
    const rows = [
      branchRow({
        id: "future",
        owner: "Alex",
        rawStatus: "awaiting-robot-review",
        status: BranchRowStatus.Draft,
      }),
    ];

    const bands = groupUniversalBranchRows(
      rows,
      grouping("owner", TableGroupOrder.Custom, "status"),
      rows
    );

    expect(bands[0]?.subgroups?.[0]?.label).toBe("Unknown");
  });
});
