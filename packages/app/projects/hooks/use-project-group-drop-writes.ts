"use client";

import { toast } from "@repo/design-system/components/ui/sonner";
import { useCallback } from "react";
import { STATUS_UPDATED_TOAST } from "../../shared/lib/status-updated-toast";
import { toastMutationError } from "../../shared/query/query-client";
import {
  type ProjectGroupChange,
  projectGroupChangeFields,
} from "../lib/project-group-change";
import {
  useUpdateProjectAssignee,
  useUpdateProjectPriority,
  useUpdateProjectStatus,
} from "./use-projects";

export function useProjectGroupDropWrites(): (
  changes: readonly ProjectGroupChange[]
) => void {
  const { mutateAsync: updateAssignee } = useUpdateProjectAssignee(SILENT);
  const { mutateAsync: updatePriority } = useUpdateProjectPriority(SILENT);
  const { mutateAsync: updateStatus } = useUpdateProjectStatus(SILENT);
  return useCallback(
    (changes) => {
      const statusWrites: Promise<unknown>[] = [];
      const otherWrites: Promise<unknown>[] = [];
      for (const change of changes) {
        const projectId = change.nextRow.id;
        const fields = projectGroupChangeFields(change);
        if (fields.priority !== undefined) {
          otherWrites.push(
            updatePriority({ projectId, priority: fields.priority })
          );
        }
        if (fields.assigneeId !== undefined) {
          otherWrites.push(
            updateAssignee({ projectId, assigneeId: fields.assigneeId })
          );
        }
        if (fields.status) {
          statusWrites.push(
            updateStatus({ projectId, status: fields.status.next })
          );
        }
      }
      Promise.all([
        Promise.allSettled(statusWrites),
        Promise.allSettled(otherWrites),
      ]).then(([statusResults, otherResults]) => {
        if (statusResults.some((result) => result.status === "fulfilled")) {
          toast.success(STATUS_UPDATED_TOAST);
        }
        const failed = [...statusResults, ...otherResults].find(
          (result): result is PromiseRejectedResult =>
            result.status === "rejected"
        );
        if (failed) {
          toastMutationError(failed.reason);
        }
      });
    },
    [updateAssignee, updatePriority, updateStatus]
  );
}

const SILENT = { suppressDefaultErrorToast: true } as const;
