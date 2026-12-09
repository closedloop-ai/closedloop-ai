"use client";

import { ConfirmationDialog } from "@repo/app/shared/components/confirmation-dialog";
import { ARTIFACT_NOUN } from "@repo/app/shared/lib/artifact-noun";
import { type CountNoun, pluralize } from "@repo/design-system/lib/count-noun";
import { type ReactNode, useCallback, useId, useState } from "react";
import type { ArtifactBulkActionPartition, ArtifactBulkRow } from "./registry";

export type MixedBulkActionRequest = ArtifactBulkActionPartition & {
  actionLabel: string;
  execute: () => Promise<boolean>;
};

export type MixedBulkActionCopy = {
  title: string;
  body: string;
  formatInapplicableRow: (row: ArtifactBulkRow) => string;
  proceedLabel: string;
  cancelLabel?: string;
};

export type MixedBulkActionCopyProvider = (
  request: MixedBulkActionRequest
) => MixedBulkActionCopy;

export function useMixedBulkActionConfirmation(
  copyProvider: MixedBulkActionCopyProvider = approvedMixedBulkActionCopy
): {
  requestConfirmation: (request: MixedBulkActionRequest) => boolean;
  confirmationDialog: ReactNode;
} {
  const titleId = useId();
  const [pending, setPending] = useState<{
    request: MixedBulkActionRequest;
    copy: MixedBulkActionCopy;
  } | null>(null);
  const [isPending, setIsPending] = useState(false);
  const requestConfirmation = useCallback(
    (request: MixedBulkActionRequest) => {
      if (request.inapplicableRows.length === 0) {
        return false;
      }
      setPending({ request, copy: copyProvider(request) });
      return true;
    },
    [copyProvider]
  );
  const confirmationDialog = pending ? (
    <ConfirmationDialog
      cancelLabel={pending.copy.cancelLabel}
      confirmDisabled={pending.request.applicableRows.length === 0}
      confirmLabel={pending.copy.proceedLabel}
      description={pending.copy.body}
      details={
        <ul
          aria-labelledby={titleId}
          className="list-disc space-y-1 pl-5 text-muted-foreground text-sm"
        >
          {pending.request.inapplicableRows.map((row) => (
            <li key={row.id}>{pending.copy.formatInapplicableRow(row)}</li>
          ))}
        </ul>
      }
      isPending={isPending}
      onConfirm={async () => {
        setIsPending(true);
        try {
          await pending.request.execute();
        } finally {
          setIsPending(false);
        }
      }}
      onOpenChange={(open) => {
        if (!open) {
          setPending(null);
        }
      }}
      open={true}
      title={pending.copy.title}
      titleId={titleId}
    />
  ) : null;
  return { requestConfirmation, confirmationDialog };
}

export function mixedBulkActionCopy(
  noun: CountNoun
): MixedBulkActionCopyProvider {
  return (request) => {
    const selectedCount = request.selectedRows.length;
    const inapplicableCount = request.inapplicableRows.length;
    const applicableCount = request.applicableRows.length;
    return {
      title: `${request.actionLabel} isn't available for ${inapplicableCount} of ${selectedCount} selected ${pluralize(noun, selectedCount)}`,
      body: `Continue with the other ${applicableCount}?`,
      formatInapplicableRow: (row) => `${row.label || row.id} (${row.kind})`,
      proceedLabel: `${request.actionLabel} for ${applicableCount}`,
    };
  };
}

export const approvedMixedBulkActionCopy: MixedBulkActionCopyProvider =
  mixedBulkActionCopy(ARTIFACT_NOUN);
