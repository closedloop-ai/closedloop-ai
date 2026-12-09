import { act, cleanup } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { ownRecordKey } from "../../../shared/remembered-view/remembered-view-record-key";
import { PROJECT_DUE_DATE_COLUMN_ID } from "../../lib/project-artifact-due-date-column";
import { projectArtifactRememberedView } from "../../lib/project-artifact-remembered-view";
import {
  currentProjectArtifactListView as currentView,
  mountProjectArtifactList as mount,
  projectId,
  resetProjectArtifactListMocks,
} from "./support/project-artifact-list-live-harness";

beforeEach(() => {
  resetProjectArtifactListMocks();
  window.localStorage.clear();
});

describe("Project Detail Due date column for remembered column sets (ISS-15214)", () => {
  it("shows the Due date column when no column set is stored", () => {
    mount("group=none");

    expect(dueDateVisible()).toBe(true);
  });

  it("adds the Due date column to a column set stored before it existed", () => {
    storeRecord({ columns: COLUMNS_STORED_BEFORE_DUE_DATE });
    mount("group=none");

    expect(dueDateVisible()).toBe(true);
    expect(currentView().controller.visibleColumnIds.has("comments")).toBe(
      false
    );
  });

  it("keeps the Due date column hidden once the reader hides it", () => {
    storeRecord({ columns: COLUMNS_STORED_BEFORE_DUE_DATE });
    mount("group=none");

    act(() =>
      currentView().controller.setVisibleColumnIds(
        (current) =>
          new Set(
            [...current].filter((id) => id !== PROJECT_DUE_DATE_COLUMN_ID)
          )
      )
    );
    cleanup();
    mount("group=none");

    expect(dueDateVisible()).toBe(false);
    expect(currentView().controller.visibleColumnIds.has("owner")).toBe(true);
  });
});

const COLUMNS_STORED_BEFORE_DUE_DATE = ["owner", "status", "updated", "tags"];

function dueDateVisible(): boolean {
  return currentView().controller.visibleColumnIds.has(
    PROJECT_DUE_DATE_COLUMN_ID
  );
}

function storeRecord(record: Record<string, unknown>) {
  const remembered = projectArtifactRememberedView("team", projectId);
  window.localStorage.setItem(
    ownRecordKey(`${remembered.declaration.keyPrefix}${remembered.key}`),
    JSON.stringify(record)
  );
}
