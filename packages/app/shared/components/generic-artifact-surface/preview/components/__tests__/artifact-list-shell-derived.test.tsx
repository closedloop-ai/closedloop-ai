import { TableDatePreset } from "@repo/design-system/components/ui/table-filters";
import { ColumnFieldKind } from "@repo/design-system/lib/column-registry";
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  genericArtifactStatusKey,
  genericArtifactStatusRoot,
} from "../../../generic-artifact-status";
import {
  ArtifactKind,
  ArtifactStatus,
  type GenericArtifact,
} from "../../fixtures";
import { ARTIFACT_GROUP_NO_VALUE } from "../artifact-list-grouping";
import {
  type ArtifactListColumnExtension,
  initialArtifactFilters,
} from "../artifact-list-model";
import { useArtifactListShellDerived } from "../artifact-list-shell-derived";

type DerivedOptions = Parameters<typeof useArtifactListShellDerived>[0];

const MINUTES_PER_DAY = 24 * 60;

function makeArtifact(
  id: string,
  overrides: Partial<GenericArtifact> = {}
): GenericArtifact {
  return {
    id,
    slug: `SLUG-${id}`,
    title: `Title ${id}`,
    summary: "",
    kind: ArtifactKind.Issue,
    status: ArtifactStatus.Todo,
    owner: "Owner A",
    ownerInitials: "OA",
    collaborators: [],
    repository: null,
    project: null,
    tags: [],
    currentVersion: "1",
    updated: "now",
    updatedAgoMinutes: 10,
    createdAgoDays: 0,
    aiSpend: 0,
    timeToReadyMinutes: 0,
    outcomeScore: 0,
    activityCount: 0,
    relationshipCount: 0,
    ...overrides,
  };
}

function makeColumn(
  overrides: Partial<ArtifactListColumnExtension> & { id: string }
): ArtifactListColumnExtension {
  return {
    label: overrides.id,
    kind: ColumnFieldKind.Text,
    width: { default: 100 },
    renderCell: () => null,
    ...overrides,
  };
}

function baseOptions(overrides: Partial<DerivedOptions> = {}): DerivedOptions {
  return {
    artifacts: [],
    buildConfiguredSummaryMetrics: undefined,
    creationKind: ArtifactKind.Issue,
    customFieldFilters: {},
    customFields: [],
    dateDimension: { present: false },
    extensionColumns: [],
    extensionFilters: {},
    favoriteArtifactIds: new Set<string>(),
    filters: initialArtifactFilters,
    groupBy: "none",
    groupOrder: "custom",
    hierarchy: undefined,
    layout: "list",
    page: 0,
    pageSize: 25,
    secondaryGroupBy: "none",
    secondaryGroupOrder: "asc",
    setFilters: vi.fn(),
    showEmptyGroups: false,
    showEmptySubgroups: false,
    sortActive: false,
    sortBy: "name",
    sortDir: "asc",
    ...overrides,
  };
}

function derive(overrides: Partial<DerivedOptions> = {}) {
  return renderHook(() => useArtifactListShellDerived(baseOptions(overrides)))
    .result.current;
}

function ids(rows: readonly GenericArtifact[]) {
  return rows.map((row) => row.id);
}

describe("filtering", () => {
  const rows = [
    makeArtifact("a", { slug: "ABC-1", title: "Alpha" }),
    makeArtifact("b", { slug: "XYZ-2", title: "Beta" }),
  ];

  it("applies the date dimension inclusively and ignores it when absent", () => {
    const dated = [
      makeArtifact("in", { updatedAgoMinutes: 7 * MINUTES_PER_DAY }),
      makeArtifact("out", { updatedAgoMinutes: 7 * MINUTES_PER_DAY + 1 }),
    ];
    const present = derive({
      artifacts: dated,
      dateDimension: { present: true, range: "7d", setRange: vi.fn() },
    });
    expect(ids(present.matchingArtifacts)).toEqual(["in"]);
    expect(ids(derive({ artifacts: dated }).matchingArtifacts)).toEqual([
      "in",
      "out",
    ]);
  });

  it("mineOnly compares the owner name when ownerId is undefined, defaulting to Ottilie Eastwick", () => {
    const owned = [
      makeArtifact("me", { owner: "Ottilie Eastwick" }),
      makeArtifact("other", { owner: "Someone" }),
    ];
    const filters = { ...initialArtifactFilters, mineOnly: true };
    expect(
      ids(derive({ artifacts: owned, filters }).matchingArtifacts)
    ).toEqual(["me"]);
    expect(
      ids(
        derive({ artifacts: owned, filters, currentUserName: "Someone" })
          .matchingArtifacts
      )
    ).toEqual(["other"]);
  });

  it("mineOnly compares ownerId to currentUserId when ownerId is defined, ignoring the name", () => {
    const owned = [
      makeArtifact("me", { owner: "Zed", ownerId: "u1" }),
      makeArtifact("named", { owner: "Ottilie Eastwick", ownerId: "u2" }),
      makeArtifact("unowned", { owner: "Ottilie Eastwick", ownerId: null }),
    ];
    const filters = { ...initialArtifactFilters, mineOnly: true };
    expect(
      ids(
        derive({ artifacts: owned, filters, currentUserId: "u1" })
          .matchingArtifacts
      )
    ).toEqual(["me"]);
    expect(derive({ artifacts: owned, filters }).matchingArtifacts).toEqual([]);
  });

  it("Created by me matches the creator, not the owner", () => {
    const rows = [
      makeArtifact("created", { creatorId: "u1", ownerId: "u2" }),
      makeArtifact("owned", { creatorId: "u2", ownerId: "u1" }),
    ];
    const filters = { ...initialArtifactFilters, mineOnly: true };
    expect(
      ids(
        derive({
          artifacts: rows,
          filters,
          currentUserId: "u1",
          mineIdentity: "creator",
        }).matchingArtifacts
      )
    ).toEqual(["created"]);
  });

  it("keeps the Issues owner match when creator and owner differ", () => {
    const rows = [
      makeArtifact("created", { creatorId: "u1", ownerId: "u2" }),
      makeArtifact("owned", { creatorId: "u2", ownerId: "u1" }),
    ];
    expect(
      ids(
        derive({
          artifacts: rows,
          filters: { ...initialArtifactFilters, mineOnly: true },
          currentUserId: "u1",
        }).matchingArtifacts
      )
    ).toEqual(["owned"]);
  });

  it("Assigned to me matches the owner under tableQuickFilters", () => {
    const rows = [
      makeArtifact("created", { creatorId: "u1", ownerId: "u2" }),
      makeArtifact("owned", { creatorId: "u2", ownerId: "u1" }),
    ];
    const filters = { ...initialArtifactFilters, mineOnly: true };
    expect(
      ids(
        derive({
          artifacts: rows,
          filters,
          currentUserId: "u1",
          tableQuickFilters: true,
        }).matchingArtifacts
      )
    ).toEqual(["owned"]);
  });

  it("favoritesOnly keeps only favorited ids", () => {
    const filters = { ...initialArtifactFilters, favoritesOnly: true };
    expect(
      ids(
        derive({
          artifacts: rows,
          filters,
          favoriteArtifactIds: new Set(["b"]),
        }).matchingArtifacts
      )
    ).toEqual(["b"]);
  });

  it("owners filter matches ownerId when present, otherwise the owner name", () => {
    const owned = [
      makeArtifact("byId", { owner: "Zed", ownerId: "u1" }),
      makeArtifact("byName", { owner: "Named" }),
    ];
    const run = (selected: string) =>
      ids(
        derive({
          artifacts: owned,
          filters: { ...initialArtifactFilters, owners: [selected] },
        }).matchingArtifacts
      );
    expect(run("u1")).toEqual(["byId"]);
    expect(run("Zed")).toEqual([]);
    expect(run("Named")).toEqual(["byName"]);
  });

  it("filters by status key, kind, and tags (tagIds preferred over tags)", () => {
    const mixed = [
      makeArtifact("todo", { status: ArtifactStatus.Todo, tags: ["t"] }),
      makeArtifact("done", {
        status: ArtifactStatus.Done,
        kind: ArtifactKind.Document,
        tags: ["label"],
        tagIds: ["tag-1"],
      }),
    ];
    const run = (patch: Partial<typeof initialArtifactFilters>) =>
      ids(
        derive({
          artifacts: mixed,
          filters: { ...initialArtifactFilters, ...patch },
        }).matchingArtifacts
      );
    expect(
      run({
        statuses: [
          genericArtifactStatusKey({
            kind: ArtifactKind.Issue,
            status: ArtifactStatus.Todo,
          }),
        ],
      })
    ).toEqual(["todo"]);
    expect(run({ kinds: [ArtifactKind.Document] })).toEqual(["done"]);
    expect(run({ tags: ["tag-1"] })).toEqual(["done"]);
    expect(run({ tags: ["label"] })).toEqual([]);
    expect(run({ tags: ["t"] })).toEqual(["todo"]);
    expect(run({ tags: ["t", "tag-1"] })).toEqual(["todo", "done"]);
  });

  it("updatedPreset keeps artifacts at or under the preset window and null keeps all", () => {
    const aged = [
      makeArtifact("edge", { updatedAgoMinutes: MINUTES_PER_DAY }),
      makeArtifact("old", { updatedAgoMinutes: MINUTES_PER_DAY + 1 }),
    ];
    const run = (updatedPreset: typeof initialArtifactFilters.updatedPreset) =>
      ids(
        derive({
          artifacts: aged,
          filters: { ...initialArtifactFilters, updatedPreset },
        }).matchingArtifacts
      );
    expect(run(TableDatePreset.Last24h)).toEqual(["edge"]);
    expect(run(TableDatePreset.Last7d)).toEqual(["edge", "old"]);
    expect(run(null)).toEqual(["edge", "old"]);
  });

  it("applies extension column filters", () => {
    const column = makeColumn({
      id: "team",
      filterValues: (artifact) => [artifact.owner],
    });
    const owned = [
      makeArtifact("a", { owner: "X" }),
      makeArtifact("b", { owner: "Y" }),
    ];
    expect(
      ids(
        derive({
          artifacts: owned,
          extensionColumns: [column],
          extensionFilters: { team: { selectedValues: ["Y"] } },
        }).matchingArtifacts
      )
    ).toEqual(["b"]);
  });
});

describe("summary metrics", () => {
  it("uses the configured builder with the filtered rows when provided", () => {
    const build = vi.fn(() => [
      { key: "k", label: "L", value: "V" },
    ]) as unknown as DerivedOptions["buildConfiguredSummaryMetrics"];
    const rows = [makeArtifact("a"), makeArtifact("b")];
    const result = derive({
      artifacts: rows,
      favoriteArtifactIds: new Set(["a"]),
      filters: { ...initialArtifactFilters, favoritesOnly: true },
      buildConfiguredSummaryMetrics: build,
    });
    expect(build).toHaveBeenCalledWith([rows[0]]);
    expect(result.summaryMetrics).toEqual([
      { key: "k", label: "L", value: "V" },
    ]);
  });

  it("falls back to the default metrics, whose first value is the filtered count", () => {
    const result = derive({
      artifacts: [makeArtifact("a"), makeArtifact("b")],
      favoriteArtifactIds: new Set(["a"]),
      filters: { ...initialArtifactFilters, favoritesOnly: true },
    });
    expect(result.summaryMetrics[0]?.value).toBe("1");
  });
});

describe("sorting", () => {
  const rows = [
    makeArtifact("old", { updatedAgoMinutes: 100 }),
    makeArtifact("new", { updatedAgoMinutes: 1 }),
    makeArtifact("mid", { updatedAgoMinutes: 50 }),
  ];

  it("keeps input order when sort is inactive", () => {
    expect(
      ids(
        derive({ artifacts: rows, sortBy: "updated", sortDir: "desc" })
          .sortedArtifacts
      )
    ).toEqual(["old", "new", "mid"]);
  });

  it("sorts ascending and descending by the column sort value", () => {
    const asc = derive({
      artifacts: rows,
      sortActive: true,
      sortBy: "updated",
      sortDir: "asc",
    });
    const desc = derive({
      artifacts: rows,
      sortActive: true,
      sortBy: "updated",
      sortDir: "desc",
    });
    expect(ids(asc.sortedArtifacts)).toEqual(["old", "mid", "new"]);
    expect(ids(desc.sortedArtifacts)).toEqual(["new", "mid", "old"]);
    expect(ids(asc.matchingArtifacts)).toEqual(["old", "new", "mid"]);
  });

  it("sorts by visible status label in the requested direction (ISS-13971)", () => {
    const statuses = [
      makeArtifact("done", { status: ArtifactStatus.Done }),
      makeArtifact("todo", { status: ArtifactStatus.Todo }),
    ];
    const asc = ids(
      derive({
        artifacts: statuses,
        sortActive: true,
        sortBy: "status",
        sortDir: "asc",
      }).sortedArtifacts
    );
    const desc = ids(
      derive({
        artifacts: statuses,
        sortActive: true,
        sortBy: "status",
        sortDir: "desc",
      }).sortedArtifacts
    );
    expect(asc).toEqual(["done", "todo"]);
    expect(desc).toEqual(["todo", "done"]);
  });

  it("prefers an extension column sortValue over the built-in value", () => {
    const column = makeColumn({
      id: "score",
      sortValue: (artifact: GenericArtifact) => artifact.activityCount,
    });
    const scored = [
      makeArtifact("high", { activityCount: 9 }),
      makeArtifact("low", { activityCount: 2 }),
    ];
    expect(
      ids(
        derive({
          artifacts: scored,
          extensionColumns: [column],
          sortActive: true,
          sortBy: "score",
        }).sortedArtifacts
      )
    ).toEqual(["low", "high"]);
  });
});

describe("filtersActive", () => {
  it("is false for no filters", () => {
    expect(derive().filtersActive).toBe(false);
    expect(derive({ customFieldFilters: { f: {} } }).filtersActive).toBe(false);
    expect(
      derive({ customFieldFilters: { f: { selectedValues: [] } } })
        .filtersActive
    ).toBe(false);
  });

  it("is true for chips, custom field filters, and extension filters", () => {
    expect(
      derive({ filters: { ...initialArtifactFilters, mineOnly: true } })
        .filtersActive
    ).toBe(true);
    expect(
      derive({ customFieldFilters: { f: { selectedValues: ["a"] } } })
        .filtersActive
    ).toBe(true);
    expect(
      derive({ customFieldFilters: { f: { min: 0 } } }).filtersActive
    ).toBe(true);
    expect(derive({ extensionFilters: { f: { max: 0 } } }).filtersActive).toBe(
      true
    );
  });
});

describe("hierarchy and board root filtering", () => {
  const root = makeArtifact("root", { parentArtifactId: null });
  const child = makeArtifact("child", { parentArtifactId: "root" });
  const hierarchy = { maxVisibleLevels: 4 };

  it("uses hierarchy ordering in list layout", () => {
    const result = derive({ artifacts: [child, root], hierarchy });
    expect(result.hierarchyView.enabled).toBe(true);
    expect(ids(result.sortedArtifacts)).toEqual(["root", "child"]);
  });

  it("keeps only parentless artifacts in board layout with a hierarchy", () => {
    const result = derive({
      artifacts: [child, root],
      hierarchy,
      layout: "board",
    });
    expect(ids(result.sortedArtifacts)).toEqual(["root"]);
  });

  it("keeps only parentless artifacts in board layout when boardRootOnly is set", () => {
    const result = derive({
      artifacts: [child, root],
      boardRootOnly: true,
      layout: "board",
    });
    expect(result.hierarchyView.enabled).toBe(false);
    expect(ids(result.sortedArtifacts)).toEqual(["root"]);
  });

  it("does not drop children in list layout with boardRootOnly and no hierarchy", () => {
    const result = derive({ artifacts: [child, root], boardRootOnly: true });
    expect(ids(result.sortedArtifacts)).toEqual(["child", "root"]);
  });

  it("does not drop children in board layout without hierarchy or boardRootOnly", () => {
    const result = derive({ artifacts: [child, root], layout: "board" });
    expect(ids(result.sortedArtifacts)).toEqual(["child", "root"]);
  });
});

describe("grouping", () => {
  it("returns no groups when groupBy is none", () => {
    expect(
      derive({ artifacts: [makeArtifact("a")] }).groupedArtifacts
    ).toBeUndefined();
  });

  it("groups by status root labelled from the status key and omits empty groups by default", () => {
    const rows = [
      makeArtifact("t1", { status: ArtifactStatus.Todo }),
      makeArtifact("d1", { status: ArtifactStatus.Done }),
      makeArtifact("t2", { status: ArtifactStatus.Todo }),
    ];
    const groups =
      derive({ artifacts: rows, groupBy: "status" }).groupedArtifacts ?? [];
    expect(groups.map((group) => group.key).sort()).toEqual(
      [
        genericArtifactStatusRoot(rows[0]!),
        genericArtifactStatusRoot(rows[1]!),
      ].sort()
    );
    const todoGroup = groups.find(
      (group) => group.key === genericArtifactStatusRoot(rows[0]!)
    );
    expect(ids(todoGroup?.items ?? [])).toEqual(["t1", "t2"]);
    expect(todoGroup?.subgroups).toBeUndefined();
  });

  it("adds empty status groups from the definitions when showEmptyGroups is set", () => {
    const rows = [makeArtifact("t1", { status: ArtifactStatus.Todo })];
    const without =
      derive({ artifacts: rows, groupBy: "status" }).groupedArtifacts ?? [];
    const withEmpty =
      derive({ artifacts: rows, groupBy: "status", showEmptyGroups: true })
        .groupedArtifacts ?? [];
    expect(without).toHaveLength(1);
    expect(withEmpty.length).toBeGreaterThan(1);
    expect(withEmpty.filter((group) => group.items.length === 0).length).toBe(
      withEmpty.length - 1
    );
  });

  it("includes an unknown status group when any artifact has an unknown status root", () => {
    const unknown = makeArtifact("dep", {
      kind: ArtifactKind.Deployment,
      status: ArtifactStatus.Done,
    });
    const groups =
      derive({ artifacts: [unknown], groupBy: "status" }).groupedArtifacts ??
      [];
    expect(groups.map((group) => group.key)).toEqual([
      genericArtifactStatusRoot(unknown),
    ]);
    expect(genericArtifactStatusRoot(unknown)).toBe("unknown");
  });

  it("groups by owner id with the owner name as label and Unassigned for null owners", () => {
    const rows = [
      makeArtifact("a", { owner: "Alice", ownerId: "u1" }),
      makeArtifact("b", { owner: "Bob", ownerId: "u2" }),
      makeArtifact("c", { owner: "Alice", ownerId: "u1" }),
      makeArtifact("n", { owner: "Nobody", ownerId: null }),
    ];
    const groups =
      derive({ artifacts: rows, groupBy: "owner" }).groupedArtifacts ?? [];
    expect(
      groups.map((group) => [group.key, group.label, ids(group.items)])
    ).toEqual([
      ["u1", "Alice", ["a", "c"]],
      ["u2", "Bob", ["b"]],
      [ARTIFACT_GROUP_NO_VALUE, "Unassigned", ["n"]],
    ]);
  });

  it("ISS-13115 AC-1 AC-3 AC-5: Custom order is A-Z, Unassigned last; Ascending and Descending are unchanged", () => {
    const owners: [string, string | null, string][] = [
      ["z", "u1", "Zara Quinn"],
      ["s", "u2", "Saffi Hingorani"],
      ["n", null, ""],
      ["c", "u3", "Cosimo Corrigan"],
      ["s2", "u2", "Saffi Hingorani"],
      ["n2", null, ""],
      ["k", "u4", "Kaito Castellane"],
    ];
    const rows = owners.map(([id, ownerId, owner]) =>
      makeArtifact(id, { owner, ownerId })
    );
    const bands = (groupOrder: DerivedOptions["groupOrder"]) =>
      (
        derive({ artifacts: rows, groupBy: "owner", groupOrder })
          .groupedArtifacts ?? []
      ).map((group) => [group.label, group.items.length]);
    expect(bands("custom")).toEqual([
      ["Cosimo Corrigan", 1],
      ["Kaito Castellane", 1],
      ["Saffi Hingorani", 2],
      ["Zara Quinn", 1],
      ["Unassigned", 2],
    ]);
    expect(bands("asc").map(([label]) => label)).toEqual([
      "Cosimo Corrigan",
      "Kaito Castellane",
      "Saffi Hingorani",
      "Unassigned",
      "Zara Quinn",
    ]);
    expect(bands("desc").map(([label]) => label)).toEqual([
      "Zara Quinn",
      "Unassigned",
      "Saffi Hingorani",
      "Kaito Castellane",
      "Cosimo Corrigan",
    ]);
  });

  it("ISS-13115 AC-3 AC-4 Owner subgroups: Custom (the level-2 resting order) is A-Z with Unassigned last; Ascending is a plain label sort", () => {
    const rows = [
      makeArtifact("z", { owner: "Zara Quinn", ownerId: "u1" }),
      makeArtifact("n", { owner: "", ownerId: null }),
      makeArtifact("a", { owner: "Ada", ownerId: "u2" }),
    ];
    const labels = (order: DerivedOptions["secondaryGroupOrder"]) =>
      derive({
        artifacts: rows,
        groupBy: "status",
        secondaryGroupBy: "owner",
        secondaryGroupOrder: order,
      }).groupedArtifacts?.[0]?.subgroups?.map((group) => group.label);
    expect(labels("custom")).toEqual(["Ada", "Zara Quinn", "Unassigned"]);
    expect(labels("asc")).toEqual(["Ada", "Unassigned", "Zara Quinn"]);
    expect(labels("desc")).toEqual(["Zara Quinn", "Unassigned", "Ada"]);
  });

  it("groups owner by name when no artifact carries an ownerId", () => {
    const rows = [
      makeArtifact("a", { owner: "Alice" }),
      makeArtifact("b", { owner: "Alice" }),
    ];
    const groups =
      derive({ artifacts: rows, groupBy: "owner" }).groupedArtifacts ?? [];
    expect(
      groups.map((group) => [group.key, group.label, ids(group.items)])
    ).toEqual([["Alice", "Alice", ["a", "b"]]]);
  });

  it("groups by a generic field using its trimmed sort value, bucketing blanks as No value", () => {
    const rows = [
      makeArtifact("a", { currentVersion: " v1 " }),
      makeArtifact("b", { currentVersion: "   " }),
      makeArtifact("c", { currentVersion: "v1" }),
    ];
    const groups =
      derive({ artifacts: rows, groupBy: "currentVersion", groupOrder: "asc" })
        .groupedArtifacts ?? [];
    expect(groups.map((group) => [group.key, ids(group.items)])).toEqual([
      [ARTIFACT_GROUP_NO_VALUE, ["b"]],
      ["v1", ["a", "c"]],
    ]);
  });

  it("uses extension groupValue and valueLabel for grouping", () => {
    const column = makeColumn({
      id: "team",
      groupValue: (artifact: GenericArtifact) => artifact.owner.toLowerCase(),
      valueLabel: (value: string) => `Team ${value}`,
    });
    const rows = [makeArtifact("a", { owner: "Red" })];
    const groups =
      derive({ artifacts: rows, groupBy: "team", extensionColumns: [column] })
        .groupedArtifacts ?? [];
    expect(groups.map((group) => [group.key, group.label])).toEqual([
      ["red", "Team red"],
    ]);
  });

  it("orders groups descending by label when asked", () => {
    const rows = [
      makeArtifact("a", { currentVersion: "a" }),
      makeArtifact("b", { currentVersion: "b" }),
    ];
    const asc =
      derive({ artifacts: rows, groupBy: "currentVersion", groupOrder: "asc" })
        .groupedArtifacts ?? [];
    const desc =
      derive({ artifacts: rows, groupBy: "currentVersion", groupOrder: "desc" })
        .groupedArtifacts ?? [];
    expect(asc.map((group) => group.key)).toEqual(["a", "b"]);
    expect(desc.map((group) => group.key)).toEqual(["b", "a"]);
  });

  it("builds subgroups from the secondary field, with empty subgroups when enabled", () => {
    const rows = [
      makeArtifact("a", { status: ArtifactStatus.Todo, currentVersion: "1" }),
      makeArtifact("b", { status: ArtifactStatus.Todo, currentVersion: "2" }),
    ];
    const subgroups = (showEmptySubgroups: boolean) =>
      derive({
        artifacts: rows,
        groupBy: "status",
        secondaryGroupBy: "currentVersion",
        secondaryGroupOrder: "desc",
        showEmptySubgroups,
      }).groupedArtifacts?.[0]?.subgroups ?? [];
    expect(subgroups(false).map((sub) => [sub.key, ids(sub.items)])).toEqual([
      ["2", ["b"]],
      ["1", ["a"]],
    ]);
  });

  it("shows empty status subgroups from definitions when showEmptySubgroups is set", () => {
    const rows = [makeArtifact("a", { owner: "Alice", ownerId: "u1" })];
    const groups =
      derive({
        artifacts: rows,
        groupBy: "owner",
        secondaryGroupBy: "status",
        showEmptySubgroups: true,
      }).groupedArtifacts ?? [];
    const subs = groups[0]?.subgroups ?? [];
    expect(subs.length).toBeGreaterThan(1);
    expect(subs.filter((sub) => sub.items.length > 0)).toHaveLength(1);
  });

  it("groups hierarchy roots with their descendants and subgroups by the root's value", () => {
    const root = makeArtifact("root", {
      parentArtifactId: null,
      currentVersion: "R",
    });
    const child = makeArtifact("child", {
      parentArtifactId: "root",
      currentVersion: "C",
    });
    const groups =
      derive({
        artifacts: [root, child],
        hierarchy: { maxVisibleLevels: 4 },
        groupBy: "currentVersion",
        secondaryGroupBy: "status",
      }).groupedArtifacts ?? [];
    expect(groups.map((group) => [group.key, ids(group.items)])).toEqual([
      ["R", ["root", "child"]],
    ]);
    expect(groups[0]?.subgroups?.map((sub) => ids(sub.items))).toEqual([
      ["root", "child"],
    ]);
  });

  it("subgroups a non-hierarchy group by each artifact's own value", () => {
    const rows = [
      makeArtifact("a", { currentVersion: "G", owner: "X" }),
      makeArtifact("b", { currentVersion: "G", owner: "Y" }),
    ];
    const groups =
      derive({
        artifacts: rows,
        groupBy: "currentVersion",
        secondaryGroupBy: "owner",
        secondaryGroupOrder: "asc",
      }).groupedArtifacts ?? [];
    expect(
      groups[0]?.subgroups?.map((sub) => [sub.key, ids(sub.items)])
    ).toEqual([
      ["X", ["a"]],
      ["Y", ["b"]],
    ]);
  });
});

describe("paging", () => {
  const rows = Array.from({ length: 5 }, (_, index) =>
    makeArtifact(`r${index}`)
  );

  it("slices the sorted rows into pages and reports the page count", () => {
    const result = derive({ artifacts: rows, pageSize: 2, page: 1 });
    expect(result.totalPages).toBe(3);
    expect(result.clampedPage).toBe(1);
    expect(result.pageStart).toBe(2);
    expect(ids(result.pagedArtifacts)).toEqual(["r2", "r3"]);
    expect(ids(result.displayedArtifacts)).toEqual(["r2", "r3"]);
  });

  it("clamps a page past the end to the last page", () => {
    const result = derive({ artifacts: rows, pageSize: 2, page: 99 });
    expect(result.clampedPage).toBe(2);
    expect(result.pageStart).toBe(4);
    expect(ids(result.pagedArtifacts)).toEqual(["r4"]);
  });

  it("reports one page for no rows", () => {
    const result = derive({ pageSize: 2, page: 3 });
    expect(result.totalPages).toBe(1);
    expect(result.clampedPage).toBe(0);
    expect(result.pagedArtifacts).toEqual([]);
  });

  it("displays every sorted row when grouped, while pagedArtifacts stays paged", () => {
    const result = derive({
      artifacts: rows,
      pageSize: 2,
      page: 0,
      groupBy: "status",
    });
    expect(ids(result.displayedArtifacts)).toEqual([
      "r0",
      "r1",
      "r2",
      "r3",
      "r4",
    ]);
    expect(ids(result.pagedArtifacts)).toEqual(["r0", "r1"]);
  });

  it("AC-1 AC-2 ALL-9-07 pages whole roots while the footer counts every artifact under them", () => {
    const roots = Array.from({ length: 26 }, (_, index) =>
      makeArtifact(`root-${index + 1}`, { parentArtifactId: null })
    );
    const child = makeArtifact("child", { parentArtifactId: "root-26" });
    const options = {
      artifacts: [...roots, child],
      hierarchy: {
        initiallyExpanded: true,
        maxVisibleLevels: 4,
      },
      pageSize: 25,
    };

    const first = derive({ ...options, page: 0 });
    const last = derive({ ...options, page: 1 });

    expect(ids(first.hierarchyPage.pagedRows)).toEqual(
      roots.slice(0, 25).map((root) => root.id)
    );
    expect(ids(last.hierarchyPage.pagedRows)).toEqual(["root-26"]);
    expect(first.hierarchyPage).toMatchObject({
      matchesBeforePage: 0,
      matchesOnPage: 25,
      total: 27,
    });
    expect(last.hierarchyPage).toMatchObject({
      matchesBeforePage: 25,
      matchesOnPage: 2,
      safePage: 1,
      total: 27,
      totalPages: 2,
    });
    expect(ids(last.hierarchyView.orderedArtifacts)).toContain("child");
    const largerPage = derive({ ...options, page: 1, pageSize: 50 });
    expect(ids(largerPage.hierarchyPage.pagedRows)).toEqual(ids(roots));
    expect(largerPage.hierarchyPage).toMatchObject({
      matchesBeforePage: 0,
      matchesOnPage: 27,
      safePage: 0,
      total: 27,
      totalPages: 1,
    });
  });

  it("ISS-13985 counts matches, never their context ancestors, across root pages", () => {
    const matching = { owner: "Owner A" };
    const other = { owner: "Owner B" };
    const artifacts = [
      makeArtifact("root-1", { ...other, parentArtifactId: null }),
      makeArtifact("child-1a", { ...matching, parentArtifactId: "root-1" }),
      makeArtifact("child-1b", { ...matching, parentArtifactId: "root-1" }),
      makeArtifact("child-1c", { ...other, parentArtifactId: "root-1" }),
      makeArtifact("root-2", { ...matching, parentArtifactId: null }),
      makeArtifact("child-2a", { ...matching, parentArtifactId: "root-2" }),
      makeArtifact("root-3", { ...other, parentArtifactId: null }),
      makeArtifact("middle-3", { ...other, parentArtifactId: "root-3" }),
      makeArtifact("grandchild-3", {
        ...matching,
        parentArtifactId: "middle-3",
      }),
      makeArtifact("root-4", { ...other, parentArtifactId: null }),
    ];
    const options = {
      artifacts,
      filters: { ...initialArtifactFilters, owners: ["Owner A"] },
      hierarchy: {
        initiallyExpanded: true,
        maxVisibleLevels: 4,
      },
      pageSize: 2,
    };

    const first = derive({ ...options, page: 0 });
    const last = derive({ ...options, page: 1 });

    expect(first.matchingArtifacts).toHaveLength(5);
    expect(ids(first.hierarchyView.rootArtifacts)).toEqual([
      "root-1",
      "root-2",
      "root-3",
    ]);
    expect(ids(first.hierarchyPage.pagedRows)).toEqual(["root-1", "root-2"]);
    expect(first.hierarchyPage).toMatchObject({
      matchesBeforePage: 0,
      matchesOnPage: 4,
      total: first.matchingArtifacts.length,
      totalPages: 2,
    });
    expect(ids(last.hierarchyPage.pagedRows)).toEqual(["root-3"]);
    expect(last.hierarchyPage).toMatchObject({
      matchesBeforePage: 4,
      matchesOnPage: 1,
      safePage: 1,
      total: 5,
    });
    expect(ids(last.hierarchyView.orderedArtifacts)).toEqual(
      expect.arrayContaining(["middle-3", "grandchild-3"])
    );
  });

  it("AC-2 ALL-9-08 sorts roots while retaining the children's nested order", () => {
    const rootZ = makeArtifact("root-z", {
      parentArtifactId: null,
      title: "Zulu",
    });
    const rootA = makeArtifact("root-a", {
      parentArtifactId: null,
      title: "Alpha",
    });
    const secondChild = makeArtifact("second-child", {
      parentArtifactId: "root-z",
      title: "Second child",
    });
    const firstChild = makeArtifact("first-child", {
      parentArtifactId: "root-z",
      title: "First child",
    });
    const result = derive({
      artifacts: [rootZ, secondChild, firstChild, rootA],
      hierarchy: {
        initiallyExpanded: true,
        maxVisibleLevels: 4,
      },
      page: 1,
      pageSize: 1,
      sortActive: true,
      sortBy: "name",
      sortDir: "asc",
    });

    expect(ids(result.hierarchyView.rootArtifacts)).toEqual([
      "root-a",
      "root-z",
    ]);
    expect(ids(result.hierarchyPage.pagedRows)).toEqual(["root-z"]);
    expect(ids(result.hierarchyView.orderedArtifacts)).toEqual([
      "root-a",
      "root-z",
      "second-child",
      "first-child",
    ]);
  });

  it("AC-3 clamps stale root pages and represents an empty filter as zero roots", () => {
    const roots = Array.from({ length: 26 }, (_, index) =>
      makeArtifact(`root-${index + 1}`, { parentArtifactId: null })
    );
    const hierarchy = { maxVisibleLevels: 4 };
    const stale = derive({
      artifacts: roots,
      hierarchy,
      page: 99,
      pageSize: 25,
    });
    expect(ids(stale.hierarchyPage.pagedRows)).toEqual(["root-26"]);
    expect(stale.hierarchyPage.safePage).toBe(1);

    const empty = derive({
      artifacts: roots,
      filters: { ...initialArtifactFilters, tags: ["no-matching-tag"] },
      hierarchy,
      page: 99,
      pageSize: 25,
    });
    expect(empty.hierarchyPage).toMatchObject({
      pagedRows: [],
      safePage: 0,
      total: 0,
      totalPages: 1,
    });
  });
});
