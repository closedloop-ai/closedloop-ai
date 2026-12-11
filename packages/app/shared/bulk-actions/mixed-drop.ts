import { toast } from "@repo/design-system/components/ui/sonner";
import {
  bulkFieldPartialMessage,
  bulkFieldUpdatedMessage,
} from "./bulk-selection-copy";
import type { MixedBulkActionRequest } from "./mixed-action-confirmation";
import type { ArtifactBulkRow } from "./registry";

export type MixedDropConfirm = (request: MixedBulkActionRequest) => boolean;

export type MixedRowDropSelection = {
  confirm: MixedDropConfirm;
  toBulkRow: (artifactId: string) => ArtifactBulkRow | null;
};

export function confirmMixedRowDrop({
  actionLabel,
  eligible,
  move,
  selection,
  sourceIds,
}: {
  actionLabel: string;
  eligible: readonly string[];
  move: (ids: readonly string[]) => void;
  selection: MixedRowDropSelection;
  sourceIds: readonly string[];
}): void {
  const rows = (ids: readonly string[]) =>
    ids.flatMap((id) => {
      const row = selection.toBulkRow(id);
      return row ? [row] : [];
    });
  selection.confirm({
    actionLabel,
    applicableRows: rows(eligible),
    execute: () => {
      move(eligible);
      return Promise.resolve(true);
    },
    inapplicableRows: rows(sourceIds.filter((id) => !eligible.includes(id))),
    selectedRows: rows(sourceIds),
  });
}

export function confirmMixedDrop<Row>({
  actionLabel,
  changes,
  confirm,
  isEligible,
  moved,
  onFailure,
  toBulkRow,
  valueLabel,
  write,
}: {
  actionLabel: string;
  changes: (row: Row) => boolean;
  confirm: MixedDropConfirm;
  isEligible: (row: Row) => boolean;
  moved: readonly Row[];
  onFailure: (error: unknown) => void;
  toBulkRow: (row: Row) => ArtifactBulkRow;
  valueLabel: string;
  write: (row: Row) => Promise<unknown> | null;
}): boolean {
  const eligible = moved.filter(isEligible);
  if (eligible.length === moved.length) {
    return false;
  }
  if (!eligible.some(changes)) {
    return true;
  }
  const ineligible = moved.filter((row) => !isEligible(row));
  confirm({
    actionLabel,
    applicableRows: eligible.map(toBulkRow),
    inapplicableRows: ineligible.map(toBulkRow),
    selectedRows: moved.map(toBulkRow),
    execute: async () => {
      const writes = eligible.flatMap((row) => {
        const pending = write(row);
        return pending ? [pending] : [];
      });
      const results = await Promise.allSettled(writes);
      const failures = results.filter(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected"
      );
      const applied = results.length - failures.length;
      if (applied > 0 && failures.length > 0) {
        toast.warning(
          bulkFieldPartialMessage(applied, failures.length, valueLabel)
        );
      } else if (applied > 0) {
        toast.success(bulkFieldUpdatedMessage(applied, valueLabel));
      } else if (failures[0]) {
        onFailure(failures[0].reason);
      }
      return applied > 0;
    },
  });
  return true;
}
