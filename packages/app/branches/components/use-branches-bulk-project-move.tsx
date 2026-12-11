"use client";

import { ArtifactBulkAction } from "@repo/api/src/types/artifact-bulk-action";
import { type ComponentProps, useState } from "react";
import { MoveEntityDialog } from "../../documents/components/move-entity-dialog";
import type { MixedBulkActionRequest } from "../../shared/bulk-actions/mixed-action-confirmation";
import { moveToProjectBulkCommand } from "../../shared/bulk-actions/move-to-project-presentation";
import {
  descriptorBulkExecutor,
  registeredArtifactDescriptors,
} from "../../shared/bulk-actions/registered-artifact-actions";
import {
  type ArtifactBulkHost,
  createArtifactBulkActionRegistry,
} from "../../shared/bulk-actions/registry";
import { useBranchesInjectedQueryClient } from "../data-source/provider";
import { branchBulkRow } from "../lib/branch-bulk-row";
import type { BranchRow } from "../lib/branch-row";

/** ISS-12670 AC-1: map selected Branch rows to the shared project move flow. */
export function useBranchesBulkProjectMove(
  post: ArtifactBulkHost["post"],
  onMixedSelection: (request: MixedBulkActionRequest) => boolean
) {
  const [move, setMove] = useState<MoveRequest>();
  const injectedQueryClient = useBranchesInjectedQueryClient();

  return {
    actions: (selectedRows: readonly BranchRow[]) => {
      const entitiesByRowId = new Map(
        selectedRows.flatMap((row) =>
          row.artifactId
            ? [
                [
                  row.id,
                  { id: row.artifactId, projectId: row.projectId },
                ] as const,
              ]
            : []
        )
      );
      if (entitiesByRowId.size === 0) {
        return [];
      }
      const action = moveToProjectBulkCommand(
        ArtifactBulkAction.ChangeProject,
        (ids, selection) => {
          const entities = ids.flatMap((id) => {
            const entity = entitiesByRowId.get(id);
            return entity ? [entity] : [];
          });
          setMove({ entities, onSuccess: selection.clear });
        }
      );
      const entries = createArtifactBulkActionRegistry({
        rows: selectedRows.map(branchBulkRow),
        host: {
          post,
          canPerform: (id) => id === ArtifactBulkAction.ChangeProject,
          canApply: (_id, row) => entitiesByRowId.has(row.id),
          executors: {
            [ArtifactBulkAction.ChangeProject]: descriptorBulkExecutor(action, {
              clear: () => undefined,
              retain: () => undefined,
            }),
          },
        },
      });
      return registeredArtifactDescriptors({
        entries,
        presentations: { [ArtifactBulkAction.ChangeProject]: action },
        favoriteIds: new Set(),
        users: [],
        onCommitted: () => undefined,
        onMixedSelection,
      });
    },
    dialog: move ? (
      <MoveEntityDialog
        entities={move.entities}
        extraQueryClients={
          injectedQueryClient ? [injectedQueryClient] : undefined
        }
        onOpenChange={(open) => {
          if (!open) {
            setMove(undefined);
          }
        }}
        onSuccess={move.onSuccess}
        open
      />
    ) : null,
  };
}

type MoveRequest = {
  entities: NonNullable<ComponentProps<typeof MoveEntityDialog>["entities"]>;
  onSuccess: () => void;
};
