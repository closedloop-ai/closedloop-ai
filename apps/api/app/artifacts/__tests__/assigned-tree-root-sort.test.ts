import {
  ArtifactSubtypeInput,
  normalizeArtifactSubtype,
} from "@repo/api/src/types/artifact";
import {
  ASSIGNED_TREE_SORT_KEYS,
  ASSIGNED_TREE_SORT_TEXT_ORDERING,
  AssignedTreeSortDirection,
  AssignedTreeSortKey,
} from "@repo/api/src/types/assigned-tree-sort";
import {
  LIST_QUERY_TEXT_COLLATION,
  ListQueryTextOrdering,
} from "@repo/api/src/types/list-query-ordering-semantics";
import { ArtifactSubtype } from "@repo/database";
import { describe, expect, it } from "vitest";
import { STACK_RANK_ORDER_BY_SQL } from "../artifact-tree-shared";
import {
  assignedTreeRootOrderBySql,
  assignedTreeRootSortJoinSql,
} from "../assigned-tree-root-sort";

function rendered(sql: { sql: string; values: readonly unknown[] }): string {
  const parts = sql.sql.split("?");
  return parts.reduce(
    (text, part, index) =>
      index === 0 ? part : `${text}${String(sql.values[index - 1])}${part}`,
    ""
  );
}

const TITLE_DESCENDING = /^normalize\(a\.name, NFC\) COLLATE "[^"]+" DESC,$/;

const EVERY_DIRECTION = Object.values(AssignedTreeSortDirection);

describe("assignedTreeRootOrderBySql (ISS-12636)", () => {
  it("falls back to stack rank when no column was requested", () => {
    expect(assignedTreeRootOrderBySql(undefined).sql).toBe(
      STACK_RANK_ORDER_BY_SQL.sql
    );
  });

  it("ends EVERY column, in BOTH directions, with the stack-rank terms", () => {
    for (const key of ASSIGNED_TREE_SORT_KEYS) {
      for (const direction of EVERY_DIRECTION) {
        const text = assignedTreeRootOrderBySql({ direction, key }).sql;

        expect(text.endsWith(STACK_RANK_ORDER_BY_SQL.sql)).toBe(true);
      }
    }
  });

  it("applies the direction to the COLUMN and never to the tiebreak", () => {
    const descending = assignedTreeRootOrderBySql({
      direction: AssignedTreeSortDirection.Desc,
      key: AssignedTreeSortKey.Title,
    }).sql;

    expect(descending).toContain("a.name");
    const columnTerm = descending.slice(
      0,
      descending.length - STACK_RANK_ORDER_BY_SQL.sql.length
    );
    expect(columnTerm.trimEnd()).toMatch(TITLE_DESCENDING);
    expect(descending).toContain("a.sort_order ASC NULLS LAST");
    expect(descending).toContain("a.id ASC");
  });

  it("collates each text column with the class the contract declares", () => {
    for (const [key, ordering] of Object.entries(
      ASSIGNED_TREE_SORT_TEXT_ORDERING
    )) {
      const text = assignedTreeRootOrderBySql({
        direction: AssignedTreeSortDirection.Asc,
        key: key as AssignedTreeSortKey,
      }).sql;

      expect(text).toContain(
        `COLLATE "${LIST_QUERY_TEXT_COLLATION[ordering]}"`
      );
    }
  });

  it("ranks the slug NATURALLY, so ISS-9 precedes ISS-10", () => {
    expect(ASSIGNED_TREE_SORT_TEXT_ORDERING[AssignedTreeSortKey.Slug]).toBe(
      ListQueryTextOrdering.Natural
    );
    expect(
      assignedTreeRootOrderBySql({
        direction: AssignedTreeSortDirection.Asc,
        key: AssignedTreeSortKey.Slug,
      }).sql
    ).toContain(
      `COLLATE "${LIST_QUERY_TEXT_COLLATION[ListQueryTextOrdering.Natural]}"`
    );
  });

  it("folds an EMPTY slug to NULL rather than sorting it as the smallest string", () => {
    expect(
      assignedTreeRootOrderBySql({
        direction: AssignedTreeSortDirection.Asc,
        key: AssignedTreeSortKey.Slug,
      }).sql
    ).toContain("NULLIF(a.slug, '')");
  });

  it("orders the Updated column on the instant, with no collation", () => {
    const text = assignedTreeRootOrderBySql({
      direction: AssignedTreeSortDirection.Asc,
      key: AssignedTreeSortKey.Updated,
    }).sql;

    expect(text).toContain("a.updated_at ASC");
    expect(text).not.toContain("COLLATE");
  });

  it("maps EVERY subtype the column can hold to its document type", () => {
    const text = rendered(
      assignedTreeRootOrderBySql({
        direction: AssignedTreeSortDirection.Asc,
        key: AssignedTreeSortKey.Type,
      })
    );

    const spellings = Object.values(ArtifactSubtypeInput);
    expect(spellings).toHaveLength(Object.keys(ArtifactSubtype).length);
    for (const subtype of spellings) {
      expect(text).toContain(
        `WHEN ${subtype} THEN ${normalizeArtifactSubtype(subtype)}`
      );
    }
  });

  it("reads the artifact type for a row that is not a document", () => {
    const text = assignedTreeRootOrderBySql({
      direction: AssignedTreeSortDirection.Asc,
      key: AssignedTreeSortKey.Type,
    }).sql;

    expect(text).toContain("ELSE a.type::text");
  });
});

describe("assignedTreeRootSortJoinSql (ISS-12636)", () => {
  it("joins users ONLY for the assignee column", () => {
    for (const key of ASSIGNED_TREE_SORT_KEYS) {
      const text = assignedTreeRootSortJoinSql({
        direction: AssignedTreeSortDirection.Asc,
        key,
      }).sql;

      if (key === AssignedTreeSortKey.Assignee) {
        expect(text).toContain("LEFT JOIN users assignee");
        continue;
      }
      expect(text).toBe("");
    }
  });

  it("joins nothing when no column was requested", () => {
    expect(assignedTreeRootSortJoinSql(undefined).sql).toBe("");
  });
});
