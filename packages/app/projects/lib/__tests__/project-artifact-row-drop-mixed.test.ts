import { ArtifactBulkKind } from "@repo/api/src/types/artifact-bulk-action";
import { ProjectArtifactPlacementSource } from "@repo/api/src/types/project-artifact-placement";
import {
  BULK_NEST_ACTION_LABEL,
  BULK_REORDER_ACTION_LABEL,
} from "@repo/app/shared/bulk-actions/bulk-selection-copy";
import type { MixedBulkActionRequest } from "@repo/app/shared/bulk-actions/mixed-action-confirmation";
import type { ArtifactHierarchyDropPlacement } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-hierarchy";
import { genericArtifacts } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { describe, expect, it, vi } from "vitest";
import { submitProjectArtifactRowDrop } from "../project-artifact-hierarchy-drop";

const template = genericArtifacts[0];
if (!template) {
  throw new Error("Expected artifact fixtures");
}
const PARENT = { ...template, id: "parent", parentArtifactId: null };
const CHILD = { ...template, id: "child", parentArtifactId: PARENT.id };
const LOOSE = { ...template, id: "loose", parentArtifactId: null };
const ROWS = [PARENT, CHILD, LOOSE];

function bulkRow(id: string) {
  return { id, kind: ArtifactBulkKind.Issue, label: id };
}

function drop(
  placement: ArtifactHierarchyDropPlacement,
  sourceIds: string[],
  confirm: (request: MixedBulkActionRequest) => boolean = vi.fn(() => true)
) {
  const submitMove = vi.fn().mockResolvedValue({ placed: true });
  submitProjectArtifactRowDrop({
    controller: {
      groupBy: "none",
      groupedArtifacts: undefined,
      hierarchyView: {
        syncExpansionAfterMove: vi.fn(),
        toggleExpanded: vi.fn(),
      },
      secondaryGroupBy: "none",
    },
    mixedSelection: { confirm, toBulkRow: bulkRow },
    placement,
    row: LOOSE,
    rows: ROWS,
    sourceIds,
    submitMove,
    target: CHILD,
  });
  return submitMove;
}

describe("a mixed selection's row drop on Project Details", () => {
  it.each([
    ["inside", BULK_NEST_ACTION_LABEL],
    ["before", BULK_REORDER_ACTION_LABEL],
  ] as const)(
    "asks first for a %s drop, naming %s and the target's own ancestor",
    (placement, actionLabel) => {
      const confirm = vi.fn(() => true);
      const submitMove = drop(placement, [LOOSE.id, PARENT.id], confirm);

      expect(confirm).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          actionLabel,
          applicableRows: [bulkRow(LOOSE.id)],
          inapplicableRows: [bulkRow(PARENT.id)],
          selectedRows: [bulkRow(LOOSE.id), bulkRow(PARENT.id)],
        })
      );
      expect(submitMove).not.toHaveBeenCalled();
    }
  );

  it("moves only the rows that can take the drop, in one placement, on confirm", async () => {
    const confirm = vi.fn((_request: MixedBulkActionRequest) => true);
    const submitMove = drop("inside", [LOOSE.id, PARENT.id], confirm);
    const request = confirm.mock.calls[0]?.[0];
    if (!request) {
      throw new Error("Expected the mixed drop to ask first");
    }

    await request.execute();

    expect(submitMove).toHaveBeenCalledExactlyOnceWith({
      artifactIds: [LOOSE.id],
      placement: "inside",
      source: ProjectArtifactPlacementSource.Pointer,
      targetArtifactId: CHILD.id,
    });
  });

  it("asks first when the dragged row moves inside its selected parent", () => {
    const looseChild = {
      ...template,
      id: "loose-child",
      parentArtifactId: LOOSE.id,
    };
    const confirm = vi.fn(() => true);
    submitProjectArtifactRowDrop({
      controller: {
        groupBy: "none",
        groupedArtifacts: undefined,
        hierarchyView: {
          syncExpansionAfterMove: vi.fn(),
          toggleExpanded: vi.fn(),
        },
        secondaryGroupBy: "none",
      },
      mixedSelection: { confirm, toBulkRow: bulkRow },
      placement: "inside",
      row: CHILD,
      rows: [...ROWS, looseChild],
      sourceIds: [PARENT.id, LOOSE.id],
      submitMove: vi.fn(),
      target: looseChild,
    });

    expect(confirm).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        applicableRows: [bulkRow(PARENT.id)],
        inapplicableRows: [bulkRow(LOOSE.id)],
      })
    );
  });

  it("asks nothing and moves the selection when every row can take the drop", () => {
    const confirm = vi.fn(() => true);
    const submitMove = drop("inside", [LOOSE.id], confirm);

    expect(confirm).not.toHaveBeenCalled();
    expect(submitMove).toHaveBeenCalledTimes(1);
  });
});
