import { act, cleanup } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { buildColumnOptions } from "../../../shared/components/table-toolbar-controls";
import {
  currentProjectArtifactListView as currentView,
  mountProjectArtifactList as mount,
  projectArtifactListMocks,
  resetProjectArtifactListMocks,
} from "./support/project-artifact-list-live-harness";

const mocks = projectArtifactListMocks();
const VIEW_KEY = "table:view:project-artifacts-portable:team:project:test";
const RESTORED_COLUMNS = ["collaborators", "relatedSessions"] as const;
const UNLISTED_COLUMNS = ["currentVersion"] as const;
const OLD_COLUMNS = [
  "owner",
  "collaborators",
  "status",
  "relatedSessions",
  "comments",
  "updated",
  "currentVersion",
  "tags",
];

function store(suffix: string, data: unknown) {
  window.localStorage.setItem(
    `${VIEW_KEY}:${suffix}`,
    JSON.stringify({ savedAt: Date.now(), data })
  );
}

beforeEach(() => {
  resetProjectArtifactListMocks();
  window.localStorage.clear();
  mocks.viewStateKey = VIEW_KEY;
  mocks.realView = false;
});

function pickerColumnIds(): string[] {
  const { controller } = currentView();
  return buildColumnOptions(
    controller.configuredColumns,
    controller.customFields
  ).map((option) => option.key);
}

function leakedUnlistedColumns(): string[] {
  const { controller } = currentView();
  const pickerIds = pickerColumnIds();
  return UNLISTED_COLUMNS.filter(
    (column) =>
      controller.visibleColumnIds.has(column) ||
      controller.configuredColumns.some(
        (configured) => configured.id === column
      ) ||
      pickerIds.includes(column)
  );
}

function restoredColumns(): string[] {
  const { controller } = currentView();
  return RESTORED_COLUMNS.filter((column) =>
    controller.visibleColumnIds.has(column)
  );
}

describe("Project Detail persisted columns", () => {
  it("offers Collaborators and Related Sessions in the column picker", () => {
    mount("group=none");

    expect(pickerColumnIds()).toEqual(
      expect.arrayContaining([...RESTORED_COLUMNS])
    );
  });

  it("restores a stored column set, without currentVersion", () => {
    store("columns", OLD_COLUMNS);
    mount("group=none");

    expect(leakedUnlistedColumns()).toEqual([]);
    expect(restoredColumns()).toEqual([...RESTORED_COLUMNS]);
    expect(currentView().controller.visibleColumnIds.has("owner")).toBe(true);
  });

  it("restores the URL columns param, without currentVersion", () => {
    mount(`group=none&columns=${OLD_COLUMNS.join(",")}`);

    expect(leakedUnlistedColumns()).toEqual([]);
    expect(restoredColumns()).toEqual([...RESTORED_COLUMNS]);
    expect(currentView().controller.visibleColumnIds.has("status")).toBe(true);
  });

  it("restores a saved view, without currentVersion", () => {
    mount("group=none");
    const [base] = currentView().controller.savedViews;
    if (!base) {
      throw new Error("Expected the seeded default saved view");
    }
    cleanup();
    store("saved-views", [
      {
        ...base,
        id: "old",
        name: "Old",
        state: { ...base.state, columnIds: OLD_COLUMNS },
      },
    ]);
    mount("group=none");

    act(() => currentView().controller.applySavedView("old"));

    expect(leakedUnlistedColumns()).toEqual([]);
    expect(restoredColumns()).toEqual([...RESTORED_COLUMNS]);
    expect(currentView().controller.visibleColumnIds.has("tags")).toBe(true);
  });

  it("keeps the Related Sessions filter", () => {
    mount("group=none");

    expect(
      currentView().controller.columnFilterGroups.some(
        (group) => group.id === "relatedSessions"
      )
    ).toBe(true);
  });
});
