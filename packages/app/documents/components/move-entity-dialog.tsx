"use client";

import type {
  BatchMoveArtifactsInput,
  BatchMoveArtifactsResult,
} from "@repo/api/src/types/artifact";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { BATCH_MUTATION_ENTITY_LIMIT } from "@repo/api/src/types/batch-mutation-limits";
import {
  ProjectArtifactPlacementPosition,
  ProjectArtifactPlacementSource,
} from "@repo/api/src/types/project-artifact-placement";
import {
  invalidateBatchMovedArtifacts,
  useBatchMoveArtifacts,
} from "@repo/app/documents/hooks/use-batch-move-artifacts";
import { batchMoveUndoCalls } from "@repo/app/documents/lib/batch-move-undo";
import { useArtifactPlacement } from "@repo/app/projects/hooks/use-artifact-placement";
import { useProjectTree } from "@repo/app/projects/hooks/use-project-tree";
import { useProjects } from "@repo/app/projects/hooks/use-projects";
import { ApiError } from "@repo/app/shared/api/api-error";
import {
  bulkUndoAction,
  toastBulkResult,
  useRunBulkUndo,
} from "@repo/app/shared/bulk-actions/bulk-undo";
import { Button } from "@repo/design-system/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/design-system/components/ui/dialog";
import { Label } from "@repo/design-system/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/design-system/components/ui/select";
import { toast } from "@repo/design-system/components/ui/sonner";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { Loader2Icon } from "lucide-react";
import { useState } from "react";

type MovableEntity = {
  id: string;
  projectId?: string | null;
};

type MoveEntityDialogProps = {
  entity?: MovableEntity;
  entities?: MovableEntity[];
  teamId?: string | null;
  currentProjectId?: string | null;
  /** Also refresh a host data source that reads from an injected client. */
  extraQueryClients?: readonly QueryClient[];

  placementSourceProjectId?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: () => void;
};

export function MoveEntityDialog({
  entity,
  entities,
  teamId,
  currentProjectId,
  extraQueryClients,
  placementSourceProjectId,
  open,
  onOpenChange,
  onSuccess,
}: Readonly<MoveEntityDialogProps>) {
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [isBulkMoving, setIsBulkMoving] = useState(false);

  let entitiesToMove: MovableEntity[] = [];
  if (entities?.length) {
    entitiesToMove = entities;
  } else if (entity) {
    entitiesToMove = [entity];
  }
  const isBulkMove = entitiesToMove.length > 1;
  const primaryEntity = entitiesToMove[0];

  const { data: projects = [] } = useProjects(teamId ?? undefined);
  const batchMove = useBatchMoveArtifacts(extraQueryClients);
  const queryClient = useQueryClient();
  const runUndo = useRunBulkUndo();
  const moveUndoAction = (receipts: readonly BatchMoveArtifactsResult[]) =>
    bulkUndoAction(
      runUndo,
      batchMoveUndoCalls(receipts, selectedProjectId),
      () =>
        invalidateBatchMovedArtifacts(queryClient, extraQueryClients, receipts)
    );
  const placement = useArtifactPlacement(
    placementSourceProjectId ?? "",
    placementSourceProjectId !== undefined
  );
  const destinationTree = useProjectTree(selectedProjectId, {
    enabled: Boolean(placementSourceProjectId && selectedProjectId),
  });
  const sourceTree = useProjectTree(placementSourceProjectId ?? "", {
    enabled: Boolean(placementSourceProjectId),
  });

  const sharedProjectId = sharedSourceProjectId(
    entitiesToMove,
    currentProjectId
  );
  const availableProjects = projects.filter((p) => p.id !== sharedProjectId);
  const isMovePending =
    batchMove.isPending ||
    placement.isPending ||
    isBulkMoving ||
    (Boolean(placementSourceProjectId && selectedProjectId) &&
      !(
        destinationTree.data?.projectVersion && sourceTree.data?.projectVersion
      ));

  const handleMoveClick = () => {
    if (!primaryEntity) {
      return;
    }
    if (placementSourceProjectId) {
      executePlacementMove().catch(() => undefined);
      return;
    }
    if (isBulkMove) {
      executeBulkMove().catch(() => undefined);
      return;
    }
    executeSingleMove();
  };

  const executePlacementMove = async () => {
    if (!(selectedProjectId && entitiesToMove.length > 0)) {
      return;
    }
    await placement.mutateAsync({
      sourceArtifactIds: entitiesToMove.map((item) => item.id),
      destinationProjectId: selectedProjectId,
      position: ProjectArtifactPlacementPosition.Root,
      source: ProjectArtifactPlacementSource.Api,
    });
    setSelectedProjectId("");
    onOpenChange(false);
    onSuccess?.();
  };

  const executeSingleMove = () => {
    if (!primaryEntity) {
      return;
    }
    batchMove.mutate(
      {
        artifactId: primaryEntity.id,
        targetProjectId: selectedProjectId,
        includeDownstream: true,
        surface: ArtifactStatusEditSurface.RowAction,
      },
      {
        onSuccess: (receipt) => {
          toastBulkResult(
            "success",
            "Moved with all downstream items",
            moveUndoAction([receipt])
          );
          setSelectedProjectId("");
          onOpenChange(false);
          onSuccess?.();
        },
      }
    );
  };

  const moveBulk = (
    input: Pick<
      BatchMoveArtifactsInput,
      "artifactId" | "additionalArtifactIds"
    >,
    receipts: BatchMoveArtifactsResult[]
  ) =>
    batchMove
      .mutateAsync(
        {
          ...input,
          targetProjectId: selectedProjectId,
          includeDownstream: true,
          surface: ArtifactStatusEditSurface.Bulk,
        },
        {
          onError: () => undefined,
        }
      )
      .then((receipt) => {
        receipts.push(receipt);
        return receipt;
      });

  const movePerItem = async (
    items: readonly MovableEntity[],
    receipts: BatchMoveArtifactsResult[]
  ) => {
    const results = await Promise.allSettled(
      items.map((item) => moveBulk({ artifactId: item.id }, receipts))
    );
    // ISS-14491 E: a row already in the destination is a no-op the server
    // reports with nothing moved; it is neither a move nor a failure. A
    // selected child its parent's request moved counts as moved once, and a
    // root already there counts when its own request moved its downstream,
    // as the server counts it in movedRootIds.
    const movedIds = new Set(
      results.flatMap((r) =>
        r.status === "fulfilled"
          ? r.value.movedArtifacts.map(({ id }) => id)
          : []
      )
    );
    const succeeded = items.filter((item, index) => {
      const own = results[index];
      return (
        movedIds.has(item.id) ||
        (own?.status === "fulfilled" && own.value.movedArtifacts.length > 0)
      );
    }).length;
    const failed = items.filter(
      (item, index) =>
        results[index]?.status === "rejected" && !movedIds.has(item.id)
    ).length;
    return { succeeded, total: succeeded + failed };
  };

  const moveSelection = async (
    first: MovableEntity,
    rest: readonly MovableEntity[],
    receipts: BatchMoveArtifactsResult[]
  ) => {
    let refusal: unknown = null;
    const receipt = await moveBulk(
      {
        artifactId: first.id,
        additionalArtifactIds: rest.map((item) => item.id),
      },
      receipts
    ).catch((error: unknown) => {
      refusal = error;
      return null;
    });
    if (!receipt) {
      if (refusal instanceof ApiError && refusal.isNotFound()) {
        const others = await movePerItem(rest, receipts);
        return { succeeded: others.succeeded, total: 1 + others.total };
      }
      return { succeeded: 0, total: rest.length + 1 };
    }
    if (receipt.movedRootIds) {
      const notFound = receipt.notFoundArtifactIds?.length ?? 0;
      return {
        succeeded: receipt.movedRootIds.length,
        total: receipt.movedRootIds.length + notFound,
      };
    }
    const others = await movePerItem(rest, receipts);
    return { succeeded: 1 + others.succeeded, total: 1 + others.total };
  };

  const executeBulkMove = async () => {
    const [first, ...rest] = entitiesToMove;
    if (!(selectedProjectId && first)) {
      return;
    }
    setIsBulkMoving(true);
    const receipts: BatchMoveArtifactsResult[] = [];
    try {
      const { succeeded, total } =
        entitiesToMove.length > BATCH_MUTATION_ENTITY_LIMIT
          ? await movePerItem(entitiesToMove, receipts)
          : await moveSelection(first, rest, receipts);
      const failed = total - succeeded;
      if (total === 0) {
        toast.info(ALREADY_IN_PROJECT_MESSAGE);
      } else if (failed === 0) {
        toastBulkResult(
          "success",
          movedItemsMessage(succeeded),
          moveUndoAction(receipts)
        );
      } else if (succeeded > 0) {
        toastBulkResult(
          "warning",
          `Moved ${succeeded} of ${total} items. ${failed} failed.`,
          moveUndoAction(receipts)
        );
      } else {
        toast.error("Failed to move items. Please try again.");
        return;
      }
      setSelectedProjectId("");
      onOpenChange(false);
      onSuccess?.();
    } catch {
    } finally {
      setIsBulkMoving(false);
    }
  };

  return (
    <Dialog
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          setSelectedProjectId("");
        }
        onOpenChange(nextOpen);
      }}
      open={open}
    >
      <DialogContent data-preserve-artifact-selection="">
        <DialogHeader>
          <DialogTitle>Move to Project</DialogTitle>
          <DialogDescription>
            Select the project you want to move{" "}
            {isBulkMove ? "these items" : "this item"} to.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="project-select">Select project</Label>
            <Select
              onValueChange={setSelectedProjectId}
              value={selectedProjectId}
            >
              <SelectTrigger
                aria-label="Select destination project"
                id="project-select"
              >
                <SelectValue placeholder="Choose a project" />
              </SelectTrigger>
              <SelectContent data-preserve-artifact-selection="">
                {availableProjects.length === 0 ? (
                  <SelectItem disabled value="no-projects">
                    No available projects
                  </SelectItem>
                ) : (
                  availableProjects.map((project) => (
                    <SelectItem key={project.id} value={project.id}>
                      {project.name}
                    </SelectItem>
                  ))
                )}
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button
            disabled={isMovePending}
            onClick={() => onOpenChange(false)}
            variant="outline"
          >
            Cancel
          </Button>
          <Button
            disabled={
              !selectedProjectId ||
              availableProjects.length === 0 ||
              isMovePending
            }
            onClick={handleMoveClick}
          >
            {isMovePending ? (
              <>
                <Loader2Icon className="mr-2 size-4 animate-spin" />
                Moving...
              </>
            ) : (
              "Move"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * ISS-14491 E (Daveth Oakhurst, 2026-11-24, "option 2"): the one project every
 * selected row is already in, which a move there would not change; a row
 * without a project counts as the dialog's current project.
 */
function sharedSourceProjectId(
  entities: readonly MovableEntity[],
  currentProjectId: string | null | undefined
): string | null | undefined {
  if (entities.length === 0) {
    return currentProjectId;
  }
  const projectIds = new Set(
    entities.map((entity) => entity.projectId ?? currentProjectId)
  );
  return projectIds.size === 1 ? [...projectIds][0] : undefined;
}

/**
 * ISS-14491 E case 15: Daveth Oakhurst, 2026-11-24, "for the zero case, shouldn't
 * we instead show some template like \"All items already in selected
 * project\"", then "shorten this if there's better wording"; the fleet
 * orchestrator chose this wording under that delegation.
 */
const ALREADY_IN_PROJECT_MESSAGE = "Already in that project";

/** ISS-14491 E case 14 (Daveth Oakhurst, 2026-11-24): one row reads singular. */
function movedItemsMessage(count: number): string {
  return count === 1
    ? "Moved 1 item successfully"
    : `Moved ${count} items successfully`;
}
