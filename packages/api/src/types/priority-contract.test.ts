import { describe, expect, it } from "vitest";
import { ArtifactStatusEditSurface } from "./artifact-status-contract";
import { Priority } from "./common";
import {
  ARTIFACT_PRIORITY_EDIT_SURFACE_VALUES,
  ArtifactPriorityCommitResult,
  isArtifactPriorityEditSurface,
  isPriority,
} from "./priority-contract";

const EXPECTED_MEMBERS = ["LOW", "MEDIUM", "HIGH", "URGENT"];

const NON_MEMBERS = [
  "CRITICAL",
  "urgent",
  "Urgent",
  "NONE",
  "",
  " HIGH ",
  "toString",
  "constructor",
  null,
  undefined,
  0,
  3,
  {},
  [],
  ["HIGH"],
];

describe("priority contract", () => {
  it("narrows exactly the persisted vocabulary", () => {
    expect(Object.values(Priority).sort()).toEqual(
      [...EXPECTED_MEMBERS].sort()
    );
    for (const member of EXPECTED_MEMBERS) {
      expect(isPriority(member)).toBe(true);
    }
  });

  it("narrows nothing else", () => {
    for (const value of NON_MEMBERS) {
      expect(isPriority(value)).toBe(false);
    }
  });

  it("does not accept the casing of a near-miss", () => {
    expect(isPriority("urgent")).toBe(false);
    expect(isPriority(Priority.Urgent)).toBe(true);
  });

  it("rejects a prototype key, which `in` would accept", () => {
    expect(isPriority("toString")).toBe(false);
    expect(isPriority("constructor")).toBe(false);
    expect(isPriority(Priority.Low)).toBe(true);
  });
});

describe("artifact priority edit surfaces", () => {
  it("accepts the three surfaces that write a priority", () => {
    expect(
      isArtifactPriorityEditSurface(ArtifactStatusEditSurface.Detail)
    ).toBe(true);
    expect(
      isArtifactPriorityEditSurface(ArtifactStatusEditSurface.InlineCell)
    ).toBe(true);
    expect(isArtifactPriorityEditSurface(ArtifactStatusEditSurface.Bulk)).toBe(
      true
    );
  });

  it("refuses board — a kanban column is a status, so no drag writes a priority", () => {
    expect(isArtifactPriorityEditSurface(ArtifactStatusEditSurface.Board)).toBe(
      false
    );
  });

  it("refuses row_action — the projects-table item writes no artifact priority", () => {
    expect(
      isArtifactPriorityEditSurface(ArtifactStatusEditSurface.RowAction)
    ).toBe(false);
  });

  it("derives its value list from the same table, with nothing extra in it", () => {
    expect([...ARTIFACT_PRIORITY_EDIT_SURFACE_VALUES].sort()).toEqual(
      [
        ArtifactStatusEditSurface.Bulk,
        ArtifactStatusEditSurface.Detail,
        ArtifactStatusEditSurface.InlineCell,
      ].sort()
    );
  });

  it("has exactly one commit result, and it is `committed`", () => {
    expect(Object.values(ArtifactPriorityCommitResult)).toEqual(["committed"]);
  });
});
