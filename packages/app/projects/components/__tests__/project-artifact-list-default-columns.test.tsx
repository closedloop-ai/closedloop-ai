import { beforeEach, describe, expect, it } from "vitest";
import {
  currentProjectArtifactListView as currentView,
  mountProjectArtifactList as mount,
  resetProjectArtifactListMocks,
} from "./support/project-artifact-list-live-harness";

beforeEach(resetProjectArtifactListMocks);

const DERIVED_OR_TYPE_TABLE_COLUMNS = [
  "collaborators",
  "relatedSessions",
  "currentVersion",
] as const;
const RESTORED_DERIVED_COLUMNS = ["collaborators", "relatedSessions"] as const;
const ARTIFACT_TABLE_COLUMNS = [
  "owner",
  "status",
  "comments",
  "updated",
  "tags",
] as const;

describe("Project Detail default columns (ISS-13043 AC-5)", () => {
  it.each(DERIVED_OR_TYPE_TABLE_COLUMNS)(
    "does not show %s by default on the portable page",
    (column) => {
      mount("group=none");

      expect(currentView().controller.visibleColumnIds.has(column)).toBe(false);
    }
  );

  it.each(ARTIFACT_TABLE_COLUMNS)(
    "keeps the Artifact-table column %s on by default on the portable page",
    (column) => {
      mount("group=none");

      expect(currentView().controller.visibleColumnIds.has(column)).toBe(true);
    }
  );

  it.each(RESTORED_DERIVED_COLUMNS)(
    "renders %s when a saved or linked view enables it (ISS-14616)",
    (column) => {
      mount(`group=none&columns=owner,${column}`);

      expect(currentView().controller.visibleColumnIds.has(column)).toBe(true);
    }
  );

  it.each(RESTORED_DERIVED_COLUMNS)(
    "renders %s on a typed Project tab when enabled (ISS-14616)",
    (column) => {
      mount(`group=none&columns=owner,${column}`, undefined, "issues");

      expect(currentView().controller.visibleColumnIds.has(column)).toBe(true);
    }
  );

  it("still drops the type-table currentVersion column from a linked view", () => {
    mount("group=none&columns=owner,currentVersion");

    expect(
      currentView().controller.visibleColumnIds.has("currentVersion")
    ).toBe(false);
    expect(currentView().controller.visibleColumnIds.has("owner")).toBe(true);
  });
});
