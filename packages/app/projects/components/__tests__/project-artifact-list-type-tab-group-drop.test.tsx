import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status";
import { IssueStatus } from "@repo/api/src/types/document";
import type { ProjectTreeDetailsResponse } from "@repo/api/src/types/project-tree";
import { manualReorderHandleLabel } from "@repo/app/shared/lib/manual-reorder-handle-label";
import { act, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  artifact,
  currentProjectArtifactListView as currentView,
  firstId,
  mountProjectArtifactList as mount,
  projectArtifactListMocks,
  resetProjectArtifactListMocks,
  secondId,
  showCompletedProjectArtifacts,
} from "./support/project-artifact-list-live-harness";

const mocks = projectArtifactListMocks();

const tree: ProjectTreeDetailsResponse = {
  nodes: [
    { root: artifact(firstId, "First"), children: [] },
    {
      root: { ...artifact(secondId, "Second"), status: IssueStatus.Done },
      children: [],
    },
  ],
  externalParents: [],
  projectVersion: "version-from-rendered-tree",
  hierarchyRevision: "hierarchy-from-rendered-tree",
};

function firstRow() {
  const row = currentView().controller.matchingArtifacts.find(
    (candidate) => candidate.id === firstId
  );
  if (!row) {
    throw new Error("Expected the first row");
  }
  return row;
}

beforeEach(() => {
  globalThis.localStorage.clear();
  resetProjectArtifactListMocks();
  mocks.realView = true;
  showCompletedProjectArtifacts();
});

describe("ProjectArtifactList group drop on a type tab", () => {
  it("takes the drop unsorted and writes the status alone, with no placement", async () => {
    mount("group=status", tree, "issues");

    const handle = await screen.findByRole("button", {
      name: manualReorderHandleLabel("First"),
    });
    expect(handle).toBeEnabled();
    expect(
      currentView().host.canGroupDrop?.(
        firstRow(),
        "status",
        ARTIFACT_STATUS_ROOT.Done
      )
    ).toBe(true);
    act(() =>
      currentView().controller.applyGroupDrop(
        firstId,
        "status",
        ARTIFACT_STATUS_ROOT.Done
      )
    );

    await waitFor(() =>
      expect(mocks.updateAsync).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ id: firstId, status: IssueStatus.Done })
      )
    );
    expect(mocks.placement).not.toHaveBeenCalled();
  });

  it("writes position on the All tab for the same unsorted drop", async () => {
    mount("group=status", tree);

    act(() =>
      currentView().controller.applyGroupDrop(
        firstId,
        "status",
        ARTIFACT_STATUS_ROOT.Done
      )
    );

    await waitFor(() => expect(mocks.placement).toHaveBeenCalledTimes(1));
    expect(mocks.updateAsync).not.toHaveBeenCalled();
  });
});
