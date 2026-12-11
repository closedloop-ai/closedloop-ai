import { describe, expect, it } from "vitest";
import {
  type ArtifactAssignment,
  allSeenAssignments,
  myArtifactAssignments,
  myArtifacts,
} from "../my-artifacts-design-fixtures";
import {
  compareAssignedOn,
  countNewAssignments,
  isNewAssignment,
  sortByAssignedOn,
} from "../my-artifacts-design-model";

function assignment(
  assignedOn: string | null,
  overrides: Partial<ArtifactAssignment> = {}
): ArtifactAssignment {
  return { assignedOn, seen: false, selfCreated: false, ...overrides };
}

describe("My Artifacts assignment order (PRD-852, ISS-14623)", () => {
  it("lists the newest assignment first and unknown dates last", () => {
    const ids = sortByAssignedOn(myArtifacts, myArtifactAssignments).map(
      ({ id }) => id
    );
    expect(ids).toEqual([
      "artifact-1",
      "artifact-5",
      "artifact-4",
      "artifact-2",
      "artifact-7",
      "artifact-3",
      "artifact-6",
    ]);
  });

  it("keeps unknown dates after dated ones in both directions", () => {
    const dated = assignment("2026-11-20T00:00:00Z");
    const unknown = assignment(null);
    expect(compareAssignedOn(unknown, dated, "asc")).toBeGreaterThan(0);
    expect(compareAssignedOn(unknown, dated, "desc")).toBeGreaterThan(0);
    expect(compareAssignedOn(dated, unknown, "asc")).toBeLessThan(0);
    expect(compareAssignedOn(unknown, assignment(null), "desc")).toBe(0);
  });

  it("breaks a tie on the same date by id, so the order is stable", () => {
    const same = "2026-11-20T00:00:00Z";
    const [first, second] = myArtifacts;
    if (!(first && second)) {
      throw new Error("fixtures missing");
    }
    const ids = sortByAssignedOn([second, first], {
      [first.id]: assignment(same),
      [second.id]: assignment(same),
    }).map(({ id }) => id);
    expect(ids).toEqual([first.id, second.id].sort());
  });
});

describe("new assignments (PRD-852, ISS-14623)", () => {
  it("counts unseen assignments and never self-created work", () => {
    expect(countNewAssignments(myArtifacts, myArtifactAssignments)).toBe(3);
    expect(isNewAssignment(assignment("2026-11-20T00:00:00Z"))).toBe(true);
    expect(
      isNewAssignment(assignment("2026-11-20T00:00:00Z", { seen: true }))
    ).toBe(false);
    expect(
      isNewAssignment(assignment("2026-11-20T00:00:00Z", { selfCreated: true }))
    ).toBe(false);
    expect(isNewAssignment(undefined)).toBe(false);
  });

  it("counts nothing once every assignment is seen", () => {
    expect(countNewAssignments(myArtifacts, allSeenAssignments)).toBe(0);
  });

  it("counts an artifact once even when it is listed twice", () => {
    const [first] = myArtifacts;
    if (!first) {
      throw new Error("fixtures missing");
    }
    expect(countNewAssignments([first, first], myArtifactAssignments)).toBe(1);
  });
});
