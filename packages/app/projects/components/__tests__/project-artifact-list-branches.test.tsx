import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { Priority } from "@repo/api/src/types/common";
import { IssueStatus } from "@repo/api/src/types/document";
import {
  ProjectArtifactPlacementPosition,
  ProjectArtifactPlacementSource,
} from "@repo/api/src/types/project-artifact-placement";
import { GenericArtifactStatus } from "@repo/app/shared/components/generic-artifact-surface/generic-artifact-status";
import { act } from "@testing-library/react";
import { isValidElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  currentProjectArtifactListView as currentView,
  firstId,
  mountProjectArtifactList as mount,
  projectArtifactListMocks,
  projectId,
  resetProjectArtifactListMocks,
  secondId,
  tree,
} from "./support/project-artifact-list-live-harness";

const mocks = projectArtifactListMocks();
const TARGET_PROJECT = "66666666-6666-4666-8666-666666666666";

beforeEach(resetProjectArtifactListMocks);

type MoveHandler = (
  projectId: string,
  rowIds?: readonly string[]
) => Promise<unknown>;

function bulkMove(
  node: ReactNode = currentView().host.bulkActions
): MoveHandler {
  if (!isValidElement<{ actions?: ReactNode; onMove?: MoveHandler }>(node)) {
    throw new Error("Expected bulk move actions");
  }
  if (node.props.onMove) {
    return node.props.onMove;
  }
  return bulkMove(node.props.actions);
}

function selectBoth() {
  act(() =>
    currentView().controller.setSelectedArtifactIds(
      new Set([firstId, secondId])
    )
  );
}

describe("ProjectArtifactList move-to-project branches", () => {
  it("does nothing when manual ordering is on but placement is not permitted", async () => {
    mocks.capability.mockReturnValue(false);
    mount();
    selectBoth();
    await act(() => bulkMove()(TARGET_PROJECT));
    expect(mocks.placement).not.toHaveBeenCalled();
  });

  it("places named rows on the destination and keeps the selection", async () => {
    mount();
    selectBoth();
    await act(() => bulkMove()(TARGET_PROJECT, [firstId]));
    expect(mocks.placement).toHaveBeenCalledWith({
      sourceArtifactIds: [firstId],
      destinationProjectId: TARGET_PROJECT,
      position: ProjectArtifactPlacementPosition.Root,
      expectedProjectVersions: { [projectId]: tree.projectVersion },
      source: ProjectArtifactPlacementSource.Api,
    });
    expect(currentView().controller.selectedArtifactIds.size).toBe(2);
  });
});

describe("ProjectArtifactList rename and status branches", () => {
  it("skips the write when the trimmed title is unchanged", () => {
    mount();
    act(() => currentView().controller.updateArtifactTitle(firstId, " First "));
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("advances the inline draft after an unchanged title when asked", () => {
    mount();
    act(() =>
      currentView().controller.updateArtifactTitle(firstId, "First", {
        advanceToNewRow: true,
      })
    );
    expect(currentView().controller.inlineDraftContext?.afterArtifactId).toBe(
      firstId
    );
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("writes a changed, trimmed title", () => {
    mount();
    act(() =>
      currentView().controller.updateArtifactTitle(firstId, " Renamed ")
    );
    expect(mocks.update).toHaveBeenCalledWith(
      { id: firstId, title: "Renamed" },
      expect.anything()
    );
  });

  it("ignores a status change for an unknown row and writes a raw status for a known one", () => {
    mount();
    act(() =>
      currentView().controller.changeArtifactStatus(
        "missing",
        GenericArtifactStatus.Done
      )
    );
    expect(mocks.update).not.toHaveBeenCalled();
    act(() =>
      currentView().controller.changeArtifactStatus(
        firstId,
        GenericArtifactStatus.Done
      )
    );
    expect(mocks.update).toHaveBeenCalledWith({
      id: firstId,
      status: IssueStatus.Done,
      surface: ArtifactStatusEditSurface.Board,
    });
  });
});

describe("ProjectArtifactList group drop branches", () => {
  it("ignores a drop for a row that is not rendered", () => {
    mount("group=status");
    act(() =>
      currentView().controller.applyGroupDrop(
        "missing",
        "status",
        ARTIFACT_STATUS_ROOT.Done
      )
    );
    expect(mocks.placement).not.toHaveBeenCalled();
  });

  it("skips a list drop with manual ordering on when the tree has no version", () => {
    mount("group=status", { ...tree, projectVersion: undefined });
    act(() =>
      currentView().controller.applyGroupDrop(
        firstId,
        "status",
        ARTIFACT_STATUS_ROOT.Done
      )
    );
    expect(mocks.placement).not.toHaveBeenCalled();
  });

  it("sends a Board drop with its surface even without a rendered version", () => {
    mount("group=status", { ...tree, projectVersion: undefined });
    act(() =>
      currentView().controller.applyGroupDrop(
        firstId,
        "status",
        ARTIFACT_STATUS_ROOT.Done,
        undefined,
        undefined,
        "end",
        ArtifactStatusEditSurface.Board
      )
    );
    expect(mocks.placement).toHaveBeenCalledWith({
      sourceArtifactIds: [firstId],
      destinationProjectId: projectId,
      position: ProjectArtifactPlacementPosition.Root,
      rootUpdates: { status: IssueStatus.Done },
      surface: ArtifactStatusEditSurface.Board,
      source: ProjectArtifactPlacementSource.Pointer,
    });
  });

  it("allows a group drop that carries a secondary value on the Status-grouped list", () => {
    mount("group=status");
    const row = currentView().controller.artifacts.find(
      (item) => item.id === firstId
    );
    if (!row) {
      throw new Error("Expected the first row");
    }
    expect(
      currentView().host.canGroupDrop?.(
        row,
        "status",
        ARTIFACT_STATUS_ROOT.Done,
        "priority",
        Priority.High
      )
    ).toBe(true);
  });
});

describe("ProjectArtifactList related sessions column", () => {
  function relatedColumn() {
    const column = currentView().controller.extensionColumns.find(
      (candidate) => candidate.id === "relatedSessions"
    );
    if (!column) {
      throw new Error("Expected the related sessions column");
    }
    return column;
  }

  function row(id: string) {
    const found = currentView().controller.artifacts.find(
      (item) => item.id === id
    );
    if (!found) {
      throw new Error(`Expected row ${id}`);
    }
    return found;
  }

  it("matches only rows the server-side session match returned", () => {
    mount();
    const column = relatedColumn();
    expect(column.matchesFilter?.(row(firstId), [])).toBe(false);
    expect(column.matchesFilter?.(row(secondId), [])).toBe(true);
    expect(column.matchesFilter?.(row(secondId), ["other"])).toBe(false);
  });

  it("falls back to no values and the raw id without session results", () => {
    mount();
    const column = relatedColumn();
    expect(column.filterValues?.(row(firstId))).toEqual([]);
    expect(column.valueLabel?.("session-x", [])).toBe("session-x");
  });
});

describe("ProjectArtifactList unresolvable group drop", () => {
  it("drops nothing when the tag group has no matching tag", () => {
    mount("group=tags");
    act(() => currentView().controller.applyGroupDrop(firstId, "tags", "Nope"));
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
