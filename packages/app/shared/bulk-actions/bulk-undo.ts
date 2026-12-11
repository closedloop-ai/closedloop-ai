"use client";

import {
  isUndoableCommand,
  type UndoApiCall,
  type UndoCommandContext,
  UndoCommandRefusalError,
  type UndoCommandValue,
  UndoEntityType,
  UndoMutationKind,
} from "@repo/api/src/types/undo-command";
import { undoRegistryEntryFor } from "@repo/api/src/types/undo-command-registry";
import { toast } from "@repo/design-system/components/ui/sonner";
import {
  QueryClient,
  QueryClientContext,
  useMutation,
} from "@tanstack/react-query";
import { useContext, useMemo } from "react";
import { useApiClientOptional } from "../api/use-api-client-optional";
import { signedInIdentityChangeCount } from "../auth/signed-in-identity";
import { dispatchUndoCalls } from "../lib/undo-dispatch";
import { BULK_UNDO_LABEL } from "./bulk-selection-copy";

export type BulkUndo = {
  calls: readonly UndoApiCall[];
  refresh: () => unknown;
  isCurrent: () => boolean;
};

export type RunBulkUndo = (undo: BulkUndo) => void;

export function useRunBulkUndo(): RunBulkUndo | undefined {
  const client = useApiClientOptional();
  const ambientQueryClient = useContext(QueryClientContext);
  const fallbackQueryClient = useMemo(() => new QueryClient(), []);
  const mutation = useMutation(
    {
      mutationFn: async (undo: BulkUndo) => {
        if (!client) {
          throw new Error("Bulk undo requires an API client");
        }
        await dispatchUndoCalls(client, undo.calls, undo.isCurrent);
      },
      onSettled: (_data, _error, undo) => undo.refresh(),
    },
    ambientQueryClient ?? fallbackQueryClient
  );
  return client ? mutation.mutate : undefined;
}

export function bulkUndoCalls(
  kind: UndoMutationKind,
  context: UndoCommandContext
): readonly UndoApiCall[] | undefined {
  const entry = undoRegistryEntryFor(kind);
  if (!isUndoableCommand(entry) || context.entity.ids.length === 0) {
    return undefined;
  }
  try {
    const calls = entry.inverse(context);
    return calls.length > 0 ? calls : undefined;
  } catch (error) {
    if (!(error instanceof UndoCommandRefusalError)) {
      queueMicrotask(() => {
        throw error;
      });
    }
    return undefined;
  }
}

export function bulkFieldUndoContext(input: {
  appliedIds: readonly string[];
  priorById: ReadonlyMap<string, UndoCommandValue>;
  value: UndoCommandValue;
  transactionIds: readonly string[];
  entityType?: UndoEntityType;
}): UndoCommandContext | undefined {
  const priorValue: Record<string, UndoCommandValue> = {};
  const newValue: Record<string, UndoCommandValue> = {};
  const movedIds: string[] = [];
  for (const id of input.appliedIds) {
    const prior = input.priorById.get(id);
    if (prior === undefined) {
      return undefined;
    }
    if (prior !== input.value) {
      movedIds.push(id);
      priorValue[id] = prior;
      newValue[id] = input.value;
    }
  }
  if (movedIds.length === 0) {
    return undefined;
  }
  const [transactionId, ...others] = input.transactionIds;
  return {
    entity: {
      type: input.entityType ?? UndoEntityType.Artifact,
      ids: movedIds,
    },
    priorValue,
    newValue,
    ...(transactionId && others.length === 0
      ? { forwardTransactionId: transactionId }
      : {}),
  };
}

export type BulkUndoAction = { label: string; onClick: () => void };

export function bulkUndoAction(
  run: RunBulkUndo | undefined,
  calls: readonly UndoApiCall[] | undefined,
  refresh: () => unknown
): BulkUndoAction | undefined {
  if (!(run && calls)) {
    return undefined;
  }
  const offeredAt = signedInIdentityChangeCount();
  const isCurrent = () => signedInIdentityChangeCount() === offeredAt;
  return {
    label: BULK_UNDO_LABEL,
    onClick: () => {
      if (isCurrent()) {
        run({ calls, refresh, isCurrent });
      }
    },
  };
}

export function toastBulkResult(
  kind: "success" | "warning",
  message: string,
  action: BulkUndoAction | undefined
): void {
  if (action) {
    toast[kind](message, { action });
    return;
  }
  toast[kind](message);
}

export const BULK_FIELD_UNDO_KIND = {
  status: UndoMutationKind.ArtifactBulkStatusChange,
  priority: UndoMutationKind.ArtifactPriorityChange,
  owner: UndoMutationKind.ArtifactAssigneeChange,
} as const;
