import {
  migrateSavedColumnOrder,
  migrateSavedHiddenColumns,
  relocateColumnToCanonicalSlot,
  SESSIONS_HIDDEN_MIGRATION_COLUMN_IDS,
  SESSIONS_HIDDEN_MIGRATION_STEPS,
  SESSIONS_HIDDEN_MIGRATION_V1_VERSION,
  SESSIONS_SAVED_VIEW_HIDDEN_VERSION,
  SESSIONS_SAVED_VIEW_UNVERSIONED,
  SESSIONS_SAVED_VIEW_VERSION,
} from "@repo/app/agents/lib/sessions-saved-view-migration";
import {
  SESSIONS_COLUMN_WIDTH_PX,
  SESSIONS_COST_COLUMN_ID,
  SESSIONS_DATA_COLUMN_ORDER,
  SESSIONS_DEFAULT_HIDDEN_COLUMN_IDS,
  SESSIONS_LEAD_COLUMN_MIN_WIDTH_PX,
  SESSIONS_LEGIBLE_COLUMN_BUDGET_PX,
} from "@repo/app/agents/lib/sessions-table-columns";
import { describe, expect, it } from "vitest";

const ISS_4890_CANONICAL_ORDER: readonly string[] = [
  "owner",
  "status",
  "cost",
  "repo",
  "branches",
  "pr",
  "started",
  "merge",
  "harness",
  "model",
  "duration",
  "autonomy",
  "lastActivity",
];

const PERSISTED_COST_LATE = [
  "owner",
  "status",
  "repo",
  "branches",
  "pr",
  SESSIONS_COST_COLUMN_ID,
  "started",
  "merge",
];

describe("relocateColumnToCanonicalSlot (ISS-4890)", () => {
  it("moves the column to the slot after its last surviving canonical predecessor", () => {
    const next = relocateColumnToCanonicalSlot(
      PERSISTED_COST_LATE,
      ISS_4890_CANONICAL_ORDER,
      SESSIONS_COST_COLUMN_ID
    );

    expect(next).toEqual([
      "owner",
      "status",
      SESSIONS_COST_COLUMN_ID,
      "repo",
      "branches",
      "pr",
      "started",
      "merge",
    ]);
  });

  it("leaves every other column in the exact relative order the user arranged them", () => {
    const next = relocateColumnToCanonicalSlot(
      PERSISTED_COST_LATE,
      ISS_4890_CANONICAL_ORDER,
      SESSIONS_COST_COLUMN_ID
    );

    const withoutCost = (ids: readonly string[]) =>
      ids.filter((id) => id !== SESSIONS_COST_COLUMN_ID);
    expect(withoutCost(next)).toEqual(withoutCost(PERSISTED_COST_LATE));
    expect(next).toHaveLength(PERSISTED_COST_LATE.length);
  });

  it("anchors to the user's own arrangement, not a fixed canonical index", () => {
    const userOrder = [
      "repo",
      "branches",
      "owner",
      "status",
      "pr",
      SESSIONS_COST_COLUMN_ID,
      "started",
    ];

    expect(
      relocateColumnToCanonicalSlot(
        userOrder,
        ISS_4890_CANONICAL_ORDER,
        SESSIONS_COST_COLUMN_ID
      )
    ).toEqual([
      "repo",
      "branches",
      "owner",
      "status",
      SESSIONS_COST_COLUMN_ID,
      "pr",
      "started",
    ]);
  });

  it("leads with the column when none of its canonical predecessors survive", () => {
    const userOrder = ["repo", "branches", SESSIONS_COST_COLUMN_ID, "pr"];

    expect(
      relocateColumnToCanonicalSlot(
        userOrder,
        ISS_4890_CANONICAL_ORDER,
        SESSIONS_COST_COLUMN_ID
      )
    ).toEqual([SESSIONS_COST_COLUMN_ID, "repo", "branches", "pr"]);
  });

  it("is a no-op for an order that already has the column in its canonical slot", () => {
    const alreadyCorrect = [
      "owner",
      "status",
      SESSIONS_COST_COLUMN_ID,
      "repo",
      "pr",
    ];

    expect(
      relocateColumnToCanonicalSlot(
        alreadyCorrect,
        ISS_4890_CANONICAL_ORDER,
        SESSIONS_COST_COLUMN_ID
      )
    ).toEqual(alreadyCorrect);
  });

  it("leaves an order that does not list the column alone", () => {
    const withoutCost = ["owner", "status", "repo", "pr"];

    expect(
      relocateColumnToCanonicalSlot(
        withoutCost,
        ISS_4890_CANONICAL_ORDER,
        SESSIONS_COST_COLUMN_ID
      )
    ).toEqual(withoutCost);
  });

  it("declines an id this build's canonical order does not know", () => {
    const userOrder = ["owner", "retired-column", "status"];

    expect(
      relocateColumnToCanonicalSlot(
        userOrder,
        ISS_4890_CANONICAL_ORDER,
        "retired-column"
      )
    ).toEqual(userOrder);
  });

  it("never mutates its input", () => {
    const input = [...PERSISTED_COST_LATE];
    relocateColumnToCanonicalSlot(
      input,
      ISS_4890_CANONICAL_ORDER,
      SESSIONS_COST_COLUMN_ID
    );
    expect(input).toEqual(PERSISTED_COST_LATE);
  });
});

describe("migrateSavedColumnOrder (ISS-4890)", () => {
  it("relocates Cost and stamps the current version for an unversioned view", () => {
    const result = migrateSavedColumnOrder(
      PERSISTED_COST_LATE,
      ISS_4890_CANONICAL_ORDER,
      SESSIONS_SAVED_VIEW_UNVERSIONED
    );

    expect(result.columnOrder.indexOf(SESSIONS_COST_COLUMN_ID)).toBe(2);
    expect(result.version).toBe(SESSIONS_SAVED_VIEW_VERSION);
  });

  it("runs ONCE: an already-migrated view is left exactly as the user left it", () => {
    const userMovedItBack = [
      "owner",
      "status",
      "repo",
      "pr",
      SESSIONS_COST_COLUMN_ID,
    ];

    const result = migrateSavedColumnOrder(
      userMovedItBack,
      ISS_4890_CANONICAL_ORDER,
      SESSIONS_SAVED_VIEW_VERSION
    );

    expect(result.columnOrder).toEqual(userMovedItBack);
    expect(result.version).toBe(SESSIONS_SAVED_VIEW_VERSION);
  });

  it("preserves a version written by a newer build rather than rolling it back", () => {
    const futureVersion = SESSIONS_SAVED_VIEW_VERSION + 5;

    const result = migrateSavedColumnOrder(
      PERSISTED_COST_LATE,
      ISS_4890_CANONICAL_ORDER,
      futureVersion
    );

    expect(result.columnOrder).toEqual(PERSISTED_COST_LATE);
    expect(result.version).toBe(futureVersion);
  });

  it("stamps an empty (natural-order) view so the check is not re-derived every load", () => {
    const result = migrateSavedColumnOrder(
      [],
      ISS_4890_CANONICAL_ORDER,
      SESSIONS_SAVED_VIEW_UNVERSIONED
    );

    expect(result.columnOrder).toEqual([]);
    expect(result.version).toBe(SESSIONS_SAVED_VIEW_VERSION);
  });
});

const SESSIONS_BUDGET_GEOMETRY = {
  budgetPx: SESSIONS_LEGIBLE_COLUMN_BUDGET_PX,
  leadWidthPx: SESSIONS_LEAD_COLUMN_MIN_WIDTH_PX,
  widthsPx: SESSIONS_COLUMN_WIDTH_PX,
};

function columnEndPx(
  order: readonly string[],
  columnId: string,
  hiddenColumnIds: ReadonlySet<string> = new Set()
): number {
  let endPx = SESSIONS_LEAD_COLUMN_MIN_WIDTH_PX;
  for (const id of order) {
    if (!hiddenColumnIds.has(id)) {
      endPx += SESSIONS_COLUMN_WIDTH_PX[id] ?? 0;
    }
    if (id === columnId) {
      return endPx;
    }
  }
  return endPx;
}

describe("relocateColumnToCanonicalSlot fold budget (ISS-4890 review)", () => {
  it("clamps left of an anchor that itself sits past the fold", () => {
    const userOrder = [
      "repo",
      "branches",
      "owner",
      "status",
      "pr",
      SESSIONS_COST_COLUMN_ID,
    ];
    expect(columnEndPx(userOrder, SESSIONS_COST_COLUMN_ID)).toBeGreaterThan(
      SESSIONS_LEGIBLE_COLUMN_BUDGET_PX
    );

    const next = relocateColumnToCanonicalSlot(
      userOrder,
      ISS_4890_CANONICAL_ORDER,
      SESSIONS_COST_COLUMN_ID,
      SESSIONS_BUDGET_GEOMETRY
    );

    expect(next).toEqual([
      "repo",
      SESSIONS_COST_COLUMN_ID,
      "branches",
      "owner",
      "status",
      "pr",
    ]);
    expect(columnEndPx(next, SESSIONS_COST_COLUMN_ID)).toBeLessThanOrEqual(
      SESSIONS_LEGIBLE_COLUMN_BUDGET_PX
    );
  });

  it("clamps left when a predecessor is dragged to the END of the order", () => {
    const userOrder = [
      "status",
      "repo",
      "branches",
      "pr",
      SESSIONS_COST_COLUMN_ID,
      "started",
      "owner",
    ];

    const next = relocateColumnToCanonicalSlot(
      userOrder,
      ISS_4890_CANONICAL_ORDER,
      SESSIONS_COST_COLUMN_ID,
      SESSIONS_BUDGET_GEOMETRY
    );

    expect(next).toEqual([
      "status",
      "repo",
      SESSIONS_COST_COLUMN_ID,
      "branches",
      "pr",
      "started",
      "owner",
    ]);
    expect(columnEndPx(next, SESSIONS_COST_COLUMN_ID)).toBeLessThanOrEqual(
      SESSIONS_LEGIBLE_COLUMN_BUDGET_PX
    );
  });

  it("leaves the canonical placement alone when it already fits the budget", () => {
    expect(
      relocateColumnToCanonicalSlot(
        PERSISTED_COST_LATE,
        ISS_4890_CANONICAL_ORDER,
        SESSIONS_COST_COLUMN_ID,
        SESSIONS_BUDGET_GEOMETRY
      )
    ).toEqual(
      relocateColumnToCanonicalSlot(
        PERSISTED_COST_LATE,
        ISS_4890_CANONICAL_ORDER,
        SESSIONS_COST_COLUMN_ID
      )
    );
  });

  it("spends no budget on hidden columns, which render no track", () => {
    const userOrder = [
      "repo",
      "branches",
      "owner",
      "status",
      "pr",
      SESSIONS_COST_COLUMN_ID,
    ];
    const hiddenColumnIds = new Set(["repo", "branches"]);

    const next = relocateColumnToCanonicalSlot(
      userOrder,
      ISS_4890_CANONICAL_ORDER,
      SESSIONS_COST_COLUMN_ID,
      { ...SESSIONS_BUDGET_GEOMETRY, hiddenColumnIds }
    );

    expect(next).toEqual([
      "repo",
      "branches",
      "owner",
      "status",
      SESSIONS_COST_COLUMN_ID,
      "pr",
    ]);
    expect(
      columnEndPx(next, SESSIONS_COST_COLUMN_ID, hiddenColumnIds)
    ).toBeLessThanOrEqual(SESSIONS_LEGIBLE_COLUMN_BUDGET_PX);
  });

  it("carries the budget through migrateSavedColumnOrder", () => {
    const userOrder = [
      "repo",
      "branches",
      "owner",
      "status",
      "pr",
      SESSIONS_COST_COLUMN_ID,
    ];

    const result = migrateSavedColumnOrder(
      userOrder,
      ISS_4890_CANONICAL_ORDER,
      SESSIONS_SAVED_VIEW_UNVERSIONED,
      SESSIONS_BUDGET_GEOMETRY
    );

    expect(
      columnEndPx(result.columnOrder, SESSIONS_COST_COLUMN_ID)
    ).toBeLessThanOrEqual(SESSIONS_LEGIBLE_COLUMN_BUDGET_PX);
    expect(result.version).toBe(SESSIONS_SAVED_VIEW_VERSION);
  });
});

describe("migrateSavedColumnOrder against the live canonical order (ISS-5315)", () => {
  it("still lands Cost inside the legible budget for an un-migrated view", () => {
    const result = migrateSavedColumnOrder(
      PERSISTED_COST_LATE,
      SESSIONS_DATA_COLUMN_ORDER,
      SESSIONS_SAVED_VIEW_UNVERSIONED,
      SESSIONS_BUDGET_GEOMETRY
    );

    expect(
      columnEndPx(result.columnOrder, SESSIONS_COST_COLUMN_ID)
    ).toBeLessThanOrEqual(SESSIONS_LEGIBLE_COLUMN_BUDGET_PX);
    expect(result.version).toBe(SESSIONS_SAVED_VIEW_VERSION);
    const withoutCost = (ids: readonly string[]) =>
      ids.filter((id) => id !== SESSIONS_COST_COLUMN_ID);
    expect(withoutCost(result.columnOrder)).toEqual(
      withoutCost(PERSISTED_COST_LATE)
    );
  });
});

describe("ISS-6005: migrateSavedHiddenColumns", () => {
  it("appends every migrated id to an unversioned hidden set, preserving existing entries and order", () => {
    const result = migrateSavedHiddenColumns(
      ["model", "pr"],
      SESSIONS_SAVED_VIEW_UNVERSIONED
    );
    expect(result.hiddenColumns).toEqual([
      "model",
      "pr",
      "merge",
      "updated",
      "started",
      "projects",
      "issues",
      "tags",
      "comments",
    ]);
    expect(result.version).toBe(SESSIONS_SAVED_VIEW_HIDDEN_VERSION);
  });

  it("is guarded on the version, not on membership: a stamped set is returned untouched", () => {
    const result = migrateSavedHiddenColumns(
      ["merge", "updated", "started", "projects", "issues"],
      SESSIONS_SAVED_VIEW_HIDDEN_VERSION
    );
    expect(result.hiddenColumns).toEqual([
      "merge",
      "updated",
      "started",
      "projects",
      "issues",
    ]);
    expect(result.version).toBe(SESSIONS_SAVED_VIEW_HIDDEN_VERSION);
  });

  it("PRESERVES a NEWER build's stamp along with its payload", () => {
    const futureVersion = SESSIONS_SAVED_VIEW_HIDDEN_VERSION + 1;
    const result = migrateSavedHiddenColumns(["model"], futureVersion);
    expect(result.hiddenColumns).toEqual(["model"]);
    expect(result.version).toBe(futureVersion);
  });

  it("returns a new array; the input is never mutated", () => {
    const input = ["model"];
    const result = migrateSavedHiddenColumns(
      input,
      SESSIONS_SAVED_VIEW_UNVERSIONED
    );
    expect(input).toEqual(["model"]);
    expect(result.hiddenColumns).not.toBe(input);
  });
});

describe("ISS-6065: every default-hidden column is migrated", () => {
  it("hides started/projects/issues for a view already stamped at v1", () => {
    const result = migrateSavedHiddenColumns(
      ["pr", "merge", "updated"],
      SESSIONS_HIDDEN_MIGRATION_V1_VERSION
    );
    expect(result.hiddenColumns).toEqual([
      "pr",
      "merge",
      "updated",
      "started",
      "projects",
      "issues",
      "tags",
      "comments",
    ]);
    expect(result.version).toBe(SESSIONS_SAVED_VIEW_HIDDEN_VERSION);
  });

  it("adds the remaining hidden columns to a v2 view that re-enabled Issues", () => {
    const result = migrateSavedHiddenColumns(
      ["pr", "merge", "updated", "started", "projects"],
      2
    );

    expect(result.hiddenColumns).toEqual([
      "pr",
      "merge",
      "updated",
      "started",
      "projects",
      "tags",
      "comments",
    ]);
    expect(result.version).toBe(SESSIONS_SAVED_VIEW_HIDDEN_VERSION);
  });

  it("does not re-apply a step the view already took: a v1 re-enable of PR sticks", () => {
    const result = migrateSavedHiddenColumns(
      ["merge", "updated"],
      SESSIONS_HIDDEN_MIGRATION_V1_VERSION
    );
    expect(result.hiddenColumns).not.toContain("pr");
    expect(result.hiddenColumns).toEqual([
      "merge",
      "updated",
      "started",
      "projects",
      "issues",
      "tags",
      "comments",
    ]);
  });

  it("names every default-hidden column across its migration payloads", () => {
    const migrated = new Set(SESSIONS_HIDDEN_MIGRATION_COLUMN_IDS);
    const unmigrated = SESSIONS_DEFAULT_HIDDEN_COLUMN_IDS.filter(
      (id) => !migrated.has(id)
    );
    expect(unmigrated).toEqual([]);
  });

  it("pins each shipped step's payload, so a new default-hidden id needs a NEW step", () => {
    expect(SESSIONS_HIDDEN_MIGRATION_STEPS).toEqual([
      { version: 1, columnIds: ["pr", "merge", "updated"] },
      { version: 2, columnIds: ["started", "projects", "issues"] },
      { version: 3, columnIds: ["tags"] },
      { version: 4, columnIds: ["comments"] },
    ]);
  });

  it("stamps the latest step's version, so a new step cannot be added without bumping", () => {
    const versions = SESSIONS_HIDDEN_MIGRATION_STEPS.map(
      (step) => step.version
    );
    expect(versions).toEqual([...versions].sort((a, b) => a - b));
    expect(new Set(versions).size).toBe(versions.length);
    expect(versions.at(-1)).toBe(SESSIONS_SAVED_VIEW_HIDDEN_VERSION);
  });
});
