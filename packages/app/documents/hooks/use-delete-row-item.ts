"use client";

import { useDeleteBranch } from "@repo/app/branches/hooks/use-delete-branch";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { getRowTypeConfig } from "@repo/app/documents/components/table/row-type-registry";
import { useDeleteDocument } from "@repo/app/documents/hooks/use-documents";
import { useCallback } from "react";

export type DeleteRowCall = { silent?: boolean };

export function useDeleteRowItem(): (
  item: DocumentRowItem,
  call?: DeleteRowCall
) => Promise<boolean> {
  const { mutateAsync: deleteBranch } = useDeleteBranch();
  const { mutateAsync: deleteDocument } = useDeleteDocument();
  const { mutateAsync: deleteBranchSilently } = useDeleteBranch(SILENT);
  const { mutateAsync: deleteDocumentSilently } = useDeleteDocument(SILENT);

  return useCallback(
    async (item: DocumentRowItem, call?: DeleteRowCall) => {
      if (getRowTypeConfig(item)?.deletable !== true) {
        return false;
      }
      const silent = call?.silent === true;
      const result =
        item.kind === "branch"
          ? await (silent ? deleteBranchSilently : deleteBranch)(item.data.id)
          : await (silent ? deleteDocumentSilently : deleteDocument)(
              item.data.id
            );
      return result.deleted ?? false;
    },
    [deleteBranch, deleteBranchSilently, deleteDocument, deleteDocumentSilently]
  );
}

const SILENT = { suppressDefaultErrorToast: true } as const;
