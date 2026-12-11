import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status";
import { IssueStatus } from "@repo/api/src/types/document";
import {
  ProjectArtifactPlacementPosition,
  ProjectArtifactPlacementSource,
} from "@repo/api/src/types/project-artifact-placement";
import {
  buildArtifactHierarchyForest,
  expansionAfterArtifactHierarchyMove,
  flattenVisibleArtifactHierarchy,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-hierarchy";
import {
  type GenericArtifact,
  genericArtifacts,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { describe, expect, it, vi } from "vitest";
import {
  nestLastPlacement,
  submitProjectArtifactHierarchyDrop,
} from "../project-artifact-hierarchy-drop";

describe("project artifact hierarchy drop", () => {
  it("opens a former leaf after a successful inside drop so the moved row stays visible", async () => {
    const source = genericArtifacts[0];
    const target = genericArtifacts[1];
    if (!(source && target)) {
      throw new Error("Expected artifact fixtures");
    }
    const rows = [source, target];
    let expanded = new Set<string>();
    const hierarchyView = {
      isExpanded: (id: string) => expanded.has(id),
      syncExpansionAfterMove: (
        nextRows: readonly GenericArtifact[],
        insideTargetId?: string
      ) => {
        expanded = expansionAfterArtifactHierarchyMove(
          nextRows,
          expanded,
          insideTargetId
        );
      },
      toggleExpanded: (id: string) => {
        expanded = new Set(expanded);
        if (expanded.has(id)) {
          expanded.delete(id);
        } else {
          expanded.add(id);
        }
      },
    };
    const controller = {
      groupBy: "none",
      secondaryGroupBy: "none",
      groupedArtifacts: undefined,
      hierarchyView,
    } satisfies Parameters<
      typeof submitProjectArtifactHierarchyDrop
    >[0]["controller"];
    const submitMove = vi.fn().mockResolvedValue({ placed: true });

    submitProjectArtifactHierarchyDrop({
      row: source,
      target,
      placement: "inside",
      controller,
      rows,
      sourceIds: [source.id],
      submitMove,
    });

    await vi.waitFor(() =>
      expect(hierarchyView.isExpanded(target.id)).toBe(true)
    );
    expect(submitMove).toHaveBeenCalledWith({
      artifactIds: [source.id],
      placement: "inside",
      targetArtifactId: target.id,
      source: ProjectArtifactPlacementSource.Pointer,
    });
    const postMoveRows = [{ ...source, parentArtifactId: target.id }, target];
    expect(
      flattenVisibleArtifactHierarchy(
        buildArtifactHierarchyForest(postMoveRows),
        expanded,
        4
      ).map((row) => row.artifact.id)
    ).toContain(source.id);
  });

  const UNRECOGNIZED_STORED_STATUS = "NOT_A_STATUS";

  function statusGroupDrop(selectedStatuses: readonly string[]) {
    const template = genericArtifacts[0];
    if (!template) {
      throw new Error("Expected artifact fixtures");
    }
    const sources = selectedStatuses.map((statusRaw, index) => ({
      ...template,
      id: `source-${index}`,
      statusRaw,
    }));
    const target = { ...template, id: "target", statusRaw: IssueStatus.Done };
    const rows = [...sources, target];
    const submitMove = vi.fn().mockResolvedValue({ placed: true });
    const hierarchyView = {
      isExpanded: () => false,
      syncExpansionAfterMove: vi.fn(),
      toggleExpanded: vi.fn(),
    };
    const [firstSource] = sources;
    if (!firstSource) {
      throw new Error("Expected a source row");
    }
    submitProjectArtifactHierarchyDrop({
      row: firstSource,
      target,
      placement: "after",
      controller: {
        groupBy: "status",
        secondaryGroupBy: "none",
        groupedArtifacts: [
          {
            key: ARTIFACT_STATUS_ROOT.Todo,
            label: ARTIFACT_STATUS_ROOT.Todo,
            items: sources,
          },
          {
            key: ARTIFACT_STATUS_ROOT.Done,
            label: ARTIFACT_STATUS_ROOT.Done,
            items: [target],
          },
        ],
        hierarchyView,
      },
      rows,
      sourceIds: sources.map((source) => source.id),
      submitMove,
    });
    return submitMove;
  }

  it("submits nothing when a selected source has an unrecognized status (ISS-13508)", () => {
    const submitMove = statusGroupDrop([
      IssueStatus.Todo,
      UNRECOGNIZED_STORED_STATUS,
    ]);

    expect(submitMove).not.toHaveBeenCalled();
  });

  it("submits the status move for an all-recognized selection (ISS-13508)", () => {
    const submitMove = statusGroupDrop([IssueStatus.Todo, IssueStatus.Backlog]);

    expect(submitMove).toHaveBeenCalledWith(
      expect.objectContaining({
        artifactIds: ["source-0", "source-1"],
        rootUpdates: { status: IssueStatus.Done },
      })
    );
  });
});

describe("project artifact nest under a sort", () => {
  const [template] = genericArtifacts;
  if (!template) {
    throw new Error("Expected artifact fixtures");
  }
  const row = (id: string, parentArtifactId: string | null) => ({
    ...template,
    id,
    parentArtifactId,
  });
  const rows = [
    row("parent", null),
    row("child-1", "parent"),
    row("child-2", "parent"),
    row("grandchild", "child-2"),
    row("source", null),
    row("leaf", null),
  ];
  const hierarchyView = {
    syncExpansionAfterMove: vi.fn(),
    toggleExpanded: vi.fn(),
  };
  const controller = {
    groupBy: "none",
    secondaryGroupBy: "none",
    groupedArtifacts: undefined,
    hierarchyView,
  };

  it("lands after the target's last direct child, skipping the moving rows", () => {
    expect(nestLastPlacement(rows, ["source"], "parent")).toEqual({
      position: ProjectArtifactPlacementPosition.After,
      targetArtifactId: "child-2",
    });
    expect(nestLastPlacement(rows, ["child-2"], "parent")).toEqual({
      position: ProjectArtifactPlacementPosition.After,
      targetArtifactId: "child-1",
    });
    expect(nestLastPlacement(rows, ["source"], "leaf")).toEqual({
      position: ProjectArtifactPlacementPosition.Inside,
      targetArtifactId: "leaf",
    });
  });

  it("submits the nest-last placement when sorted, and the plain nest otherwise", () => {
    const [parent, , , , source] = rows;
    if (!(parent && source)) {
      throw new Error("Expected rows");
    }
    const sorted = vi.fn().mockResolvedValue({ placed: true });
    submitProjectArtifactHierarchyDrop({
      row: source,
      target: parent,
      placement: "inside",
      controller,
      rows,
      sourceIds: [source.id],
      submitMove: sorted,
      nestLast: true,
    });
    expect(sorted).toHaveBeenCalledExactlyOnceWith({
      artifactIds: [source.id],
      placement: ProjectArtifactPlacementPosition.After,
      targetArtifactId: "child-2",
      source: ProjectArtifactPlacementSource.Pointer,
    });

    const unsorted = vi.fn().mockResolvedValue({ placed: true });
    submitProjectArtifactHierarchyDrop({
      row: source,
      target: parent,
      placement: "inside",
      controller,
      rows,
      sourceIds: [source.id],
      submitMove: unsorted,
    });
    expect(unsorted).toHaveBeenCalledExactlyOnceWith({
      artifactIds: [source.id],
      placement: ProjectArtifactPlacementPosition.Inside,
      targetArtifactId: parent.id,
      source: ProjectArtifactPlacementSource.Pointer,
    });
  });
});
