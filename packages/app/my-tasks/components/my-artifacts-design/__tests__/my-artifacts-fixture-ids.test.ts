import { describe, expect, it } from "vitest";
import {
  ISSUE_PROJECT_COLUMN_ID,
  issuesPrototypeColumns,
} from "../../../../artifacts/components/artifact-list-model";
import { applyArtifactBulkMutation } from "../../../../shared/components/generic-artifact-surface/preview/components/artifact-list-control-adapters";
import {
  MY_ARTIFACTS_VIEWER,
  myArtifacts,
  withFixtureIds,
} from "../my-artifacts-design-fixtures";

const projectColumn = issuesPrototypeColumns().find(
  ({ id }) => id === ISSUE_PROJECT_COLUMN_ID
);

function row(id: string) {
  const found = myArtifacts.find((artifact) => artifact.id === id);
  if (!found) {
    throw new Error(`fixture ${id} missing`);
  }
  return found;
}

describe("My Artifacts bulk edits keep the filtered ids in step (PR #10119 review)", () => {
  it("files a row moved to another project under that project for Project filter and grouping", () => {
    if (!(projectColumn?.filterValues && projectColumn.groupValue)) {
      throw new Error("the shared Project column changed shape");
    }
    const moved = withFixtureIds(
      applyArtifactBulkMutation(
        row("artifact-1"),
        "add-to-project",
        "Documents"
      )
    );
    const documents = row("artifact-5");
    expect(moved.project).toBe("Documents");
    expect(projectColumn.filterValues(moved)).toEqual(
      projectColumn.filterValues(documents)
    );
    expect(projectColumn.groupValue(moved)).toBe(
      projectColumn.groupValue(documents)
    );
  });

  it("files a reassigned row under its new owner for the Owner filter and Assigned to me", () => {
    const reassigned = withFixtureIds(
      applyArtifactBulkMutation(
        row("artifact-1"),
        "assign-owner",
        "Pascoe Birchall"
      )
    );
    expect(reassigned.owner).toBe("Pascoe Birchall");
    expect(reassigned.ownerId).toBe("Pascoe Birchall");
    expect(reassigned.ownerInitials).toBe("PB");
    expect(reassigned.ownerId).not.toBe(MY_ARTIFACTS_VIEWER.id);
  });

  it("returns a row already in step unchanged, so the grid is not re-rendered", () => {
    for (const artifact of myArtifacts) {
      expect(withFixtureIds(artifact)).toBe(artifact);
    }
  });
});
