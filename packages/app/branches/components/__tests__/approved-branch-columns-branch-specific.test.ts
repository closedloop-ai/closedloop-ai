import { artifactColumnDefinitions } from "@repo/app/shared/components/generic-artifact-surface/fixtures";
import { describe, expect, it } from "vitest";
import { APPROVED_BRANCH_COLUMN_SPECS } from "../approved-branches-grid-adapter";

const branchColumnIds = APPROVED_BRANCH_COLUMN_SPECS.map((spec) => spec.id);
const branchLabels = APPROVED_BRANCH_COLUMN_SPECS.map((spec) => spec.label);
const genericColumnIds = artifactColumnDefinitions.map((column) => column.id);

describe("the Branches list columns", () => {
  it("carry what only a branch has, under the approved headers", () => {
    expect(
      APPROVED_BRANCH_COLUMN_SPECS.filter((spec) =>
        ["sessions", "changes", "pr", "lastActivity", "repo"].includes(spec.id)
      ).map((spec) => [spec.id, spec.label])
    ).toEqual([
      ["sessions", "Linked sessions"],
      ["changes", "Changes"],
      ["pr", "Pull request"],
      ["lastActivity", "Last active"],
      ["repo", "Repository"],
    ]);
  });

  it("name the pull request, linked sessions and last activity, which the generic set does not", () => {
    for (const id of ["pr", "sessions", "lastActivity"]) {
      expect(branchColumnIds).toContain(id);
      expect(genericColumnIds).not.toContain(id);
    }
  });

  it("leave out generic columns a branch has no value for", () => {
    // cost; "Last active" replaces the

    const genericOnly = ["updated", "currentVersion", "model", "creationCost"];
    for (const id of genericOnly) {
      expect(genericColumnIds).toContain(id);
      expect(branchColumnIds as readonly string[]).not.toContain(id);
    }
    for (const label of [
      "Updated",
      "Current version",
      "Model",
      "Creation cost",
    ]) {
      expect(branchLabels).not.toContain(label);
    }
  });

  it("offers native artifact comment counts as a shared field (ISS-12661)", () => {
    expect(branchColumnIds).toContain("comments");
    expect(branchLabels).toContain("Comments");
  });
});
