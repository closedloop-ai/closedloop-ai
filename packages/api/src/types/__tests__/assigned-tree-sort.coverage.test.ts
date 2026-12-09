import { describe, expect, it } from "vitest";
import {
  ARTIFACT_STATUS_ROOT,
  type ArtifactStatusRoot,
} from "../artifact-status.ts";
import { artifactStatusLabelRankOrNull } from "../artifact-status-label-order.ts";
import {
  ASSIGNED_TREE_SORT_KEYS,
  ASSIGNED_TREE_SORT_TEXT_ORDERING,
  type AssignedTreeSort,
  AssignedTreeSortDirection,
  AssignedTreeSortKey,
  type AssignedTreeSortValues,
  compareAssignedTreeSortValues,
} from "../assigned-tree-sort.ts";
import { ListQueryTextOrdering } from "../list-query-ordering-semantics.ts";
import { PRIORITY_VALUES } from "../search-query.ts";

const Asc = AssignedTreeSortDirection.Asc;
const Desc = AssignedTreeSortDirection.Desc;

const LOWEST_PRIORITY = PRIORITY_VALUES[0];
const HIGHEST_PRIORITY = PRIORITY_VALUES.at(-1) ?? LOWEST_PRIORITY;

function row(
  overrides: Partial<AssignedTreeSortValues>
): AssignedTreeSortValues {
  return {
    title: "t",
    type: null,
    updatedAt: new Date(0),
    assigneeDisplayName: null,
    slug: null,
    statusLabelRank: null,
    priority: null,
    ...overrides,
  };
}

function cmp(
  left: Partial<AssignedTreeSortValues>,
  right: Partial<AssignedTreeSortValues>,
  key: AssignedTreeSortKey,
  direction: AssignedTreeSortDirection
): number {
  const sort: AssignedTreeSort = { key, direction };
  return compareAssignedTreeSortValues(row(left), row(right), sort);
}

describe("assigned-tree-sort constants", () => {
  it("lists every key once and freezes the list", () => {
    expect(ASSIGNED_TREE_SORT_KEYS).toEqual(Object.values(AssignedTreeSortKey));
    expect(Object.isFrozen(ASSIGNED_TREE_SORT_KEYS)).toBe(true);
  });

  it("declares the slug Natural and the other text keys Collated", () => {
    expect(ASSIGNED_TREE_SORT_TEXT_ORDERING).toEqual({
      [AssignedTreeSortKey.Title]: ListQueryTextOrdering.Collated,
      [AssignedTreeSortKey.Type]: ListQueryTextOrdering.Collated,
      [AssignedTreeSortKey.Assignee]: ListQueryTextOrdering.Collated,
      [AssignedTreeSortKey.Slug]: ListQueryTextOrdering.Natural,
    });
    expect(Object.isFrozen(ASSIGNED_TREE_SORT_TEXT_ORDERING)).toBe(true);
  });
});

describe("compareAssignedTreeSortValues: text keys", () => {
  it("orders titles ascending and negates descending", () => {
    expect(
      cmp({ title: "a" }, { title: "b" }, AssignedTreeSortKey.Title, Asc)
    ).toBeLessThan(0);
    expect(
      cmp({ title: "a" }, { title: "b" }, AssignedTreeSortKey.Title, Desc)
    ).toBeGreaterThan(0);
    expect(
      cmp({ title: "a" }, { title: "a" }, AssignedTreeSortKey.Title, Asc)
    ).toBe(0);
  });

  it("does not fold an empty title to absent: it sorts first", () => {
    expect(
      cmp({ title: "" }, { title: "a" }, AssignedTreeSortKey.Title, Asc)
    ).toBeLessThan(0);
  });

  it("orders type with absent last ascending and first descending", () => {
    expect(
      cmp({ type: "A" }, { type: "B" }, AssignedTreeSortKey.Type, Asc)
    ).toBeLessThan(0);
    expect(
      cmp({ type: null }, { type: "A" }, AssignedTreeSortKey.Type, Asc)
    ).toBe(1);
    expect(
      cmp({ type: "A" }, { type: null }, AssignedTreeSortKey.Type, Asc)
    ).toBe(-1);
    expect(
      cmp({ type: null }, { type: "A" }, AssignedTreeSortKey.Type, Desc)
    ).toBe(-1);
    expect(
      cmp({ type: null }, { type: null }, AssignedTreeSortKey.Type, Asc)
    ).toBe(0);
  });

  it("orders assignee names and parks an unassigned row last ascending", () => {
    expect(
      cmp(
        { assigneeDisplayName: "Ann" },
        { assigneeDisplayName: "Bob" },
        AssignedTreeSortKey.Assignee,
        Asc
      )
    ).toBeLessThan(0);
    expect(
      cmp(
        { assigneeDisplayName: null },
        { assigneeDisplayName: "Bob" },
        AssignedTreeSortKey.Assignee,
        Asc
      )
    ).toBe(1);
  });

  it("does not fold an empty assignee name (only the slug folds)", () => {
    expect(
      cmp(
        { assigneeDisplayName: "" },
        { assigneeDisplayName: null },
        AssignedTreeSortKey.Assignee,
        Asc
      )
    ).toBe(-1);
  });

  it("orders slugs naturally and folds an empty slug to absent", () => {
    expect(
      cmp({ slug: "ISS-9" }, { slug: "ISS-10" }, AssignedTreeSortKey.Slug, Asc)
    ).toBeLessThan(0);
    expect(
      cmp({ slug: "" }, { slug: "ISS-1" }, AssignedTreeSortKey.Slug, Asc)
    ).toBe(1);
    expect(
      cmp({ slug: "ISS-1" }, { slug: "" }, AssignedTreeSortKey.Slug, Asc)
    ).toBe(-1);
    expect(
      cmp({ slug: "" }, { slug: null }, AssignedTreeSortKey.Slug, Asc)
    ).toBe(0);
    expect(
      cmp({ slug: "" }, { slug: "ISS-1" }, AssignedTreeSortKey.Slug, Desc)
    ).toBe(-1);
  });
});

describe("compareAssignedTreeSortValues: updated", () => {
  it("returns the millisecond delta ascending and its negation descending", () => {
    const left = { updatedAt: new Date(1000) };
    const right = { updatedAt: new Date(3000) };
    expect(cmp(left, right, AssignedTreeSortKey.Updated, Asc)).toBe(-2000);
    expect(cmp(left, right, AssignedTreeSortKey.Updated, Desc)).toBe(2000);
  });
});

describe("compareAssignedTreeSortValues: priority (directed)", () => {
  it("ranks the highest priority first ascending", () => {
    expect(
      cmp(
        { priority: HIGHEST_PRIORITY },
        { priority: LOWEST_PRIORITY },
        AssignedTreeSortKey.Priority,
        Asc
      )
    ).toBeLessThan(0);
    expect(
      cmp(
        { priority: HIGHEST_PRIORITY },
        { priority: LOWEST_PRIORITY },
        AssignedTreeSortKey.Priority,
        Desc
      )
    ).toBeGreaterThan(0);
  });

  it("parks an absent priority last in both directions", () => {
    for (const direction of [Asc, Desc]) {
      expect(
        cmp(
          { priority: null },
          { priority: LOWEST_PRIORITY },
          AssignedTreeSortKey.Priority,
          direction
        )
      ).toBe(1);
      expect(
        cmp(
          { priority: LOWEST_PRIORITY },
          { priority: null },
          AssignedTreeSortKey.Priority,
          direction
        )
      ).toBe(-1);
      expect(
        cmp(
          { priority: null },
          { priority: null },
          AssignedTreeSortKey.Priority,
          direction
        )
      ).toBe(0);
    }
  });

  it("treats an unknown priority spelling as absent", () => {
    expect(
      cmp(
        { priority: "NOPE" },
        { priority: LOWEST_PRIORITY },
        AssignedTreeSortKey.Priority,
        Desc
      )
    ).toBe(1);
    expect(
      cmp(
        { priority: "NOPE" },
        { priority: null },
        AssignedTreeSortKey.Priority,
        Asc
      )
    ).toBe(0);
  });

  it("returns 0 for equal priorities", () => {
    expect(
      cmp(
        { priority: LOWEST_PRIORITY },
        { priority: LOWEST_PRIORITY },
        AssignedTreeSortKey.Priority,
        Asc
      )
    ).toBe(0);
  });
});

describe("compareAssignedTreeSortValues: status (ISS-13971 label order)", () => {
  const canceled = labelRank(ARTIFACT_STATUS_ROOT.Canceled);
  const todo = labelRank(ARTIFACT_STATUS_ROOT.Todo);

  it("ranks A to Z ascending and Z to A descending", () => {
    expect(
      cmp(
        { statusLabelRank: canceled },
        { statusLabelRank: todo },
        AssignedTreeSortKey.Status,
        Asc
      )
    ).toBeLessThan(0);
    expect(
      cmp(
        { statusLabelRank: canceled },
        { statusLabelRank: todo },
        AssignedTreeSortKey.Status,
        Desc
      )
    ).toBeGreaterThan(0);
  });

  it("parks an unranked status last in both directions", () => {
    for (const direction of [Asc, Desc]) {
      expect(
        cmp(
          { statusLabelRank: null },
          { statusLabelRank: todo },
          AssignedTreeSortKey.Status,
          direction
        )
      ).toBe(1);
      expect(
        cmp(
          { statusLabelRank: null },
          { statusLabelRank: null },
          AssignedTreeSortKey.Status,
          direction
        )
      ).toBe(0);
    }
  });
});

function labelRank(root: ArtifactStatusRoot): number | null {
  return artifactStatusLabelRankOrNull({ root });
}
