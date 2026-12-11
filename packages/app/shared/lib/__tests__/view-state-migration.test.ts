import { describe, expect, it } from "vitest";
import {
  runViewStateMigration,
  type ViewStateMigrationSpec,
} from "../view-state-migration";

function appendingStep(version: number): {
  version: number;
  apply: (value: string[]) => string[];
} {
  return { apply: (value) => [...value, `v${version}`], version };
}

function threeStepSpec(): ViewStateMigrationSpec<string[]> {
  return {
    currentVersion: 3,
    steps: [appendingStep(1), appendingStep(2), appendingStep(3)],
  };
}

describe("runViewStateMigration", () => {
  it("applies only the steps the stored stamp has not taken", () => {
    const result = runViewStateMigration(threeStepSpec(), ["stored"], 1);

    expect(result.value).toEqual(["stored", "v2", "v3"]);
    expect(result.version).toBe(3);
  });

  it("applies every step to a never-migrated view", () => {
    const result = runViewStateMigration(threeStepSpec(), [], 0);

    expect(result.value).toEqual(["v1", "v2", "v3"]);
    expect(result.version).toBe(3);
  });

  it("runs no step for a view already at the current version", () => {
    const result = runViewStateMigration(threeStepSpec(), ["stored"], 3);

    expect(result.value).toEqual(["stored"]);
    expect(result.version).toBe(3);
  });

  it("PRESERVES a stamp from a newer build, so its repair is never re-run", () => {
    const result = runViewStateMigration(threeStepSpec(), ["stored"], 9);

    expect(result.value).toEqual(["stored"]);
    expect(result.version).toBe(9);
  });

  it("stamps a view with nothing to repair, so the next load skips the check", () => {
    const result = runViewStateMigration(
      { currentVersion: 2, steps: [] },
      ["stored"],
      0
    );

    expect(result.value).toEqual(["stored"]);
    expect(result.version).toBe(2);
  });
});
