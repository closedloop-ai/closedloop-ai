import { describe, expect, it } from "vitest";
import {
  type ArtifactRow,
  artifactColumns,
  initialArtifactRows,
} from "../fixtures";
import { GenericArtifactKind } from "../generic-artifact-status";
import {
  buildGroups,
  cloneArtifact,
  columnLabel,
  filterArtifacts,
  filterOptions,
  setMembership,
  sortArtifacts,
  toggleArrayValue,
  toggleSetValue,
  uniqueFieldId,
} from "../model";

const issueRow = initialArtifactRows[0]!;
const documentRow = initialArtifactRows[1]!;
const sessionRow = initialArtifactRows[2]!;

function makeRow(id: string, overrides: Partial<ArtifactRow> = {}) {
  return { ...issueRow, id, ...overrides } satisfies ArtifactRow;
}

function ids(rows: readonly ArtifactRow[]) {
  return rows.map((row) => row.id);
}

describe("filterArtifacts", () => {
  it("returns every row when a filter has no selected values", () => {
    expect(ids(filterArtifacts(initialArtifactRows, { owner: [] }))).toEqual([
      "artifact-1",
      "artifact-2",
      "artifact-3",
    ]);
  });

  it("matches a status filter by status key, a Document row under its parent too", () => {
    expect(
      ids(filterArtifacts(initialArtifactRows, { status: ["done"] }))
    ).toEqual(["artifact-2"]);
    expect(
      ids(
        filterArtifacts(initialArtifactRows, {
          status: ["document.approved", "session.running"],
        })
      )
    ).toEqual(["artifact-2", "artifact-3"]);
  });

  it("matches other columns when any cell value is selected", () => {
    expect(
      ids(
        filterArtifacts(initialArtifactRows, {
          collaborators: ["Sam Chen"],
        })
      )
    ).toEqual(["artifact-1", "artifact-3"]);
  });

  it("requires every filtered column to match", () => {
    expect(
      ids(
        filterArtifacts(initialArtifactRows, {
          collaborators: ["Sam Chen"],
          owner: ["Pascoe Birchall"],
        })
      )
    ).toEqual([]);
  });

  it("filters on cell values for every built-in column", () => {
    const filterIds = (columnId: string, value: string) =>
      ids(filterArtifacts(initialArtifactRows, { [columnId]: [value] }));
    expect(filterIds("priority", issueRow.priority)).toEqual(["artifact-1"]);
    expect(filterIds("model", "gpt-5.6-sol")).toEqual(["artifact-2"]);
    expect(filterIds("updated", "29d ago")).toEqual(["artifact-3"]);
    expect(filterIds("tags", "Prototype")).toEqual(["artifact-3"]);
    expect(
      filterIds("relatedSessions", issueRow.relatedSessions[0]!.sessionSlug)
    ).toEqual(["artifact-1"]);
  });

  it("treats a null repository as having no filterable value", () => {
    expect(
      ids(
        filterArtifacts(initialArtifactRows, {
          repository: ["closedloop-ai/closedloop-ai"],
        })
      )
    ).toEqual(["artifact-1", "artifact-2"]);
  });

  it("treats a null creation cost as no value and stringifies a number", () => {
    expect(
      ids(filterArtifacts(initialArtifactRows, { creationCost: ["42.18"] }))
    ).toEqual(["artifact-1"]);
    expect(
      ids(filterArtifacts(initialArtifactRows, { creationCost: ["null"] }))
    ).toEqual([]);
  });

  it("sums additions and deletions for line changes, treating one null side as zero", () => {
    const additionsOnly = makeRow("only-additions", {
      additions: 5,
      deletions: null,
    });
    const deletionsOnly = makeRow("only-deletions", {
      additions: null,
      deletions: 7,
    });
    const rows = [issueRow, additionsOnly, deletionsOnly, sessionRow];
    expect(ids(filterArtifacts(rows, { lineChanges: ["226"] }))).toEqual([
      "artifact-1",
    ]);
    expect(ids(filterArtifacts(rows, { lineChanges: ["7"] }))).toEqual([
      "only-deletions",
    ]);
    expect(ids(filterArtifacts(rows, { lineChanges: ["5"] }))).toEqual([
      "only-additions",
    ]);
    expect(ids(filterArtifacts(rows, { lineChanges: ["0"] }))).toEqual([]);
  });

  it("reads custom columns as scalars, arrays, or empty", () => {
    const filterCustom = (value: string, columnId: string) =>
      ids(filterArtifacts(initialArtifactRows, { [columnId]: [value] }));
    expect(filterCustom("Build", "custom-stage")).toEqual(["artifact-1"]);
    expect(filterCustom("98", "custom-revision-count")).toEqual(["artifact-1"]);
    expect(filterCustom("Governance", "custom-capabilities")).toEqual([
      "artifact-1",
      "artifact-2",
    ]);
    expect(filterCustom("undefined", "custom-stage")).toEqual([]);
  });

  it("does not match a null custom value", () => {
    const nullCustom = makeRow("null-custom", {
      customValues: { "custom-stage": null },
    });
    expect(
      ids(filterArtifacts([nullCustom], { "custom-stage": ["null"] }))
    ).toEqual([]);
  });
});

describe("sortArtifacts", () => {
  it("returns a copy in the original order when there is no sort column", () => {
    const sorted = sortArtifacts(initialArtifactRows, null, "desc");
    expect(ids(sorted)).toEqual(ids(initialArtifactRows));
    expect(sorted).not.toBe(initialArtifactRows);
  });

  it("orders by visible status label and flips with direction (ISS-13971)", () => {
    expect(ids(sortArtifacts(initialArtifactRows, "status", "asc"))).toEqual([
      "artifact-2",
      "artifact-3",
      "artifact-1",
    ]);
    expect(ids(sortArtifacts(initialArtifactRows, "status", "desc"))).toEqual([
      "artifact-1",
      "artifact-3",
      "artifact-2",
    ]);
  });

  it("parks unknown-root status rows last in both directions", () => {
    const unknown = makeRow("unknown", {
      kind: GenericArtifactKind.Deployment,
    });
    expect(ids(sortArtifacts([unknown, issueRow], "status", "asc"))).toEqual([
      "artifact-1",
      "unknown",
    ]);
    expect(ids(sortArtifacts([unknown, issueRow], "status", "desc"))).toEqual([
      "artifact-1",
      "unknown",
    ]);
  });

  it("sorts owner by name", () => {
    expect(ids(sortArtifacts(initialArtifactRows, "owner", "asc"))).toEqual([
      "artifact-1",
      "artifact-3",
      "artifact-2",
    ]);
    expect(ids(sortArtifacts(initialArtifactRows, "owner", "desc"))).toEqual([
      "artifact-2",
      "artifact-1",
      "artifact-3",
    ]);
  });

  it("sorts collaborators by their joined names", () => {
    expect(
      ids(sortArtifacts(initialArtifactRows, "collaborators", "asc"))
    ).toEqual(["artifact-2", "artifact-3", "artifact-1"]);
  });

  it("sorts priority by rank, most urgent first when ascending", () => {
    expect(ids(sortArtifacts(initialArtifactRows, "priority", "asc"))).toEqual([
      "artifact-1",
      "artifact-2",
      "artifact-3",
    ]);
    expect(ids(sortArtifacts(initialArtifactRows, "priority", "desc"))).toEqual(
      ["artifact-3", "artifact-2", "artifact-1"]
    );
  });

  it("sorts model as text", () => {
    expect(ids(sortArtifacts(initialArtifactRows, "model", "asc"))).toEqual([
      "artifact-1",
      "artifact-3",
      "artifact-2",
    ]);
  });

  it("sorts comments numerically, not lexically", () => {
    expect(ids(sortArtifacts(initialArtifactRows, "comments", "asc"))).toEqual([
      "artifact-2",
      "artifact-1",
      "artifact-3",
    ]);
  });

  it("sorts updated with the most recent first when ascending", () => {
    expect(ids(sortArtifacts(initialArtifactRows, "updated", "asc"))).toEqual([
      "artifact-3",
      "artifact-2",
      "artifact-1",
    ]);
  });

  it("sorts current version by its digits", () => {
    const rows = [
      makeRow("v10", { currentVersion: "v10" }),
      makeRow("v9", { currentVersion: "v9" }),
      makeRow("v2", { currentVersion: "2" }),
    ];
    expect(ids(sortArtifacts(rows, "currentVersion", "asc"))).toEqual([
      "v2",
      "v9",
      "v10",
    ]);
  });

  it("sorts tags by their joined labels", () => {
    expect(ids(sortArtifacts(initialArtifactRows, "tags", "asc"))).toEqual([
      "artifact-1",
      "artifact-2",
      "artifact-3",
    ]);
  });

  it("sorts a null repository as an empty string", () => {
    expect(
      ids(sortArtifacts(initialArtifactRows, "repository", "asc"))
    ).toEqual(["artifact-3", "artifact-1", "artifact-2"]);
  });

  it("sorts a null creation cost as an empty string, which orders before numbers", () => {
    expect(
      ids(sortArtifacts(initialArtifactRows, "creationCost", "asc"))
    ).toEqual(["artifact-3", "artifact-2", "artifact-1"]);
  });

  it("sorts line changes by additions plus deletions, null counted as zero", () => {
    expect(
      ids(sortArtifacts(initialArtifactRows, "lineChanges", "asc"))
    ).toEqual(["artifact-3", "artifact-2", "artifact-1"]);
  });

  it("sorts name by title", () => {
    expect(ids(sortArtifacts(initialArtifactRows, "name", "asc"))).toEqual([
      "artifact-2",
      "artifact-3",
      "artifact-1",
    ]);
  });

  it("sorts a custom array value by its joined text", () => {
    expect(
      ids(sortArtifacts([issueRow, documentRow], "custom-capabilities", "asc"))
    ).toEqual(["artifact-2", "artifact-1"]);
  });

  it("sorts a custom scalar value and falls back to the title when absent", () => {
    expect(
      ids(sortArtifacts(initialArtifactRows, "custom-stage", "asc"))
    ).toEqual(["artifact-1", "artifact-3", "artifact-2"]);
  });
});

describe("buildGroups", () => {
  it("returns undefined for a column that cannot group", () => {
    expect(buildGroups(initialArtifactRows, null)).toBeUndefined();
    expect(buildGroups(initialArtifactRows, "model")).toBeUndefined();
  });

  it("groups by status root in semantic rank order with root labels", () => {
    expect(
      buildGroups(initialArtifactRows, "status")?.map((group) => [
        group.key,
        group.label,
        ids(group.items),
      ])
    ).toEqual([
      ["in_progress", "In progress", ["artifact-3"]],
      ["in_review", "In review", ["artifact-1"]],
      ["done", "Done", ["artifact-2"]],
    ]);
  });

  it("groups by priority most urgent first", () => {
    expect(
      buildGroups(initialArtifactRows, "priority")?.map((group) => group.key)
    ).toEqual(["HIGH", "MEDIUM", "LOW"]);
  });

  it("groups by owner in first-seen order, with the value as the label", () => {
    expect(
      buildGroups(initialArtifactRows, "owner")?.map((group) => [
        group.key,
        group.label,
        ids(group.items),
      ])
    ).toEqual([
      ["Ottilie Eastwick", "Ottilie Eastwick", ["artifact-1", "artifact-3"]],
      ["Pascoe Birchall", "Pascoe Birchall", ["artifact-2"]],
    ]);
  });
});

describe("filterOptions", () => {
  it("lists status keys for the represented kinds without unknown when every row is ranked", () => {
    const options = filterOptions("status", [issueRow]);
    expect(options).toContain("in_review");
    expect(options).not.toContain("unknown");
  });

  it("appends unknown when a row has no status rank", () => {
    const unknown = makeRow("unknown", {
      kind: GenericArtifactKind.Deployment,
    });
    expect(filterOptions("status", [issueRow, unknown]).at(-1)).toBe("unknown");
  });

  it("lists the whole priority vocabulary urgent first regardless of rows", () => {
    expect(filterOptions("priority", [])).toEqual([
      "URGENT",
      "HIGH",
      "MEDIUM",
      "LOW",
    ]);
  });

  it("lists distinct cell values for other columns", () => {
    expect(filterOptions("owner", initialArtifactRows)).toEqual([
      "Ottilie Eastwick",
      "Pascoe Birchall",
    ]);
    expect(filterOptions("custom-stage", initialArtifactRows)).toEqual([
      "Build",
      "Validate",
    ]);
  });
});

describe("uniqueFieldId", () => {
  it("slugs the label to lowercase dash-separated text", () => {
    expect(uniqueFieldId("  Release Date!! ", [])).toBe("release-date");
  });

  it("falls back to field when the label has no usable characters", () => {
    expect(uniqueFieldId("!!!", [])).toBe("field");
  });

  it("suffixes from 2 until the id is free", () => {
    const taken = ["stage", "stage-2"].map((id) => ({ id, label: id }));
    expect(uniqueFieldId("Stage", taken)).toBe("stage-3");
    expect(uniqueFieldId("Stage", taken.slice(0, 1))).toBe("stage-2");
  });
});

describe("set and array toggles", () => {
  it("setMembership adds or removes without mutating the input", () => {
    const current = new Set(["a"]);
    expect([...setMembership(current, "b", true)]).toEqual(["a", "b"]);
    expect([...setMembership(current, "a", false)]).toEqual([]);
    expect([...current]).toEqual(["a"]);
  });

  it("toggleSetValue flips membership", () => {
    expect([...toggleSetValue(new Set(["a"]), "a")]).toEqual([]);
    expect([...toggleSetValue(new Set(["a"]), "b")]).toEqual(["a", "b"]);
  });

  it("toggleArrayValue removes a present value and appends an absent one", () => {
    expect(toggleArrayValue(["a", "b"], "a")).toEqual(["b"]);
    expect(toggleArrayValue(["a"], "b")).toEqual(["a", "b"]);
  });
});

describe("columnLabel", () => {
  it("returns the column label when the id exists", () => {
    expect(columnLabel("owner", artifactColumns)).toBe("Owner");
  });

  it("returns the id itself when no column matches", () => {
    expect(columnLabel("missing-column", artifactColumns)).toBe(
      "missing-column"
    );
  });
});

describe("cloneArtifact", () => {
  it("copies nested people, values, sessions, and tags so edits do not leak", () => {
    const clone = cloneArtifact(issueRow);
    expect(clone).toEqual(issueRow);
    expect(clone.owner).not.toBe(issueRow.owner);
    expect(clone.collaborators[0]).not.toBe(issueRow.collaborators[0]);
    expect(clone.customValues).not.toBe(issueRow.customValues);
    expect(clone.relatedSessions[0]).not.toBe(issueRow.relatedSessions[0]);
    expect(clone.tags[0]).not.toBe(issueRow.tags[0]);
  });
});
