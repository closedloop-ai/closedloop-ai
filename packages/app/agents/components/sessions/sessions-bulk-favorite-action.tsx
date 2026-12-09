"use client";

import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import type {
  BulkFavoriteController,
  BulkFavoriteOutcome,
} from "@repo/app/shared/bulk-actions/bulk-favorite-change";
import { toast } from "@repo/design-system/components/ui/sonner";
import type {
  TableBulkActionDescriptor,
  TableBulkSelectionControls,
} from "@repo/design-system/components/ui/table-bulk-actions";
import { TableBulkActionUndo } from "@repo/design-system/components/ui/table-bulk-actions";
import { FAVORITE_STAR_SELECTED_CLASS } from "@repo/design-system/lib/favorite-star";
import { StarIcon } from "lucide-react";
import type { SessionsFavoriteController } from "./sessions-list-interactions";

export function sessionsFavoriteBulkActions({
  favorites,
  rows,
}: {
  favorites?: SessionsFavoriteController;
  rows: readonly SessionTableRow[];
}): readonly TableBulkActionDescriptor[] {
  return bulkFavoriteActions({ copy: SESSIONS_FAVORITE_COPY, favorites, rows });
}

export type BulkFavoriteCopy = {
  addLabel: string;
  removeLabel: string;
  failed: string;
  succeeded: (favorited: boolean, count: number) => string;
  partial: (favorited: boolean, succeeded: number, failed: number) => string;
};

export function bulkFavoriteActions<Row extends { id: string }>({
  copy,
  favorites,
  rows,
}: {
  copy: BulkFavoriteCopy;
  favorites?: BulkFavoriteController<Row>;
  rows: readonly Row[];
}): readonly TableBulkActionDescriptor[] {
  if (!favorites?.onBulkChange || favorites.isUnavailable) {
    return [];
  }
  const controller = favorites;
  const allFavorited = rows.every((row) => controller.favoriteIds.has(row.id));
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  return [
    {
      icon: (
        <StarIcon
          className={allFavorited ? FAVORITE_STAR_SELECTED_CLASS : undefined}
          fill={allFavorited ? "currentColor" : "none"}
        />
      ),
      id: BULK_FAVORITE_ACTION_ID,
      kind: "command",
      undo: TableBulkActionUndo.Supported,
      label: allFavorited ? copy.removeLabel : copy.addLabel,
      onSelect: async (rowIds, selection) => {
        const submittedSelectionGeneration = selection.getGeneration?.();
        await applySelectedRows({
          allFavorited,
          controller,
          copy,
          rowIds,
          rowsById,
          selection,
          submittedSelectionGeneration,
        });
      },
      pressed: allFavorited,
    },
  ];
}

export const BULK_FAVORITE_ACTION_ID = "favorite";

const SESSIONS_FAVORITE_COPY: BulkFavoriteCopy = {
  addLabel: "Favorite sessions",
  removeLabel: "Remove sessions from favorites",
  failed: "Couldn't update favorite sessions",
  succeeded: (favorited, count) =>
    `${favoriteVerb(favorited)} favorites for ${count} sessions`,
  partial: (favorited, succeeded, failed) =>
    `${favoriteVerb(favorited)} favorites for ${succeeded} of ${succeeded + failed} sessions. ${failed} failed.`,
};

function favoriteVerb(favorited: boolean): string {
  return favorited ? "Added to" : "Removed from";
}

async function applySelectedRows<Row extends { id: string }>({
  allFavorited,
  controller,
  copy,
  rowIds,
  rowsById,
  selection,
  submittedSelectionGeneration,
}: {
  allFavorited: boolean;
  controller: BulkFavoriteController<Row>;
  copy: BulkFavoriteCopy;
  rowIds: readonly string[];
  rowsById: ReadonlyMap<string, Row>;
  selection: TableBulkSelectionControls;
  submittedSelectionGeneration: number | undefined;
}) {
  const outcome = await applyBulkFavoriteChange({
    controller,
    copy,
    favorited: !allFavorited,
    rows: rowIds
      .map((rowId) => rowsById.get(rowId))
      .filter((row): row is Row => row !== undefined),
  });
  if (!outcome) {
    return;
  }
  if (
    submittedSelectionGeneration !== undefined &&
    selection.getGeneration?.() !== submittedSelectionGeneration
  ) {
    return;
  }
  if (outcome.failedIds.length === 0) {
    selection.clear();
    return;
  }
  selection.retain(outcome.failedIds);
}

async function applyBulkFavoriteChange<Row extends { id: string }>({
  controller,
  copy,
  favorited,
  rows,
}: {
  controller: BulkFavoriteController<Row>;
  copy: BulkFavoriteCopy;
  favorited: boolean;
  rows: readonly Row[];
}): Promise<BulkFavoriteOutcome | null> {
  const wasFavorited = new Set(
    rows
      .filter((row) => controller.favoriteIds.has(row.id))
      .map((row) => row.id)
  );
  try {
    const outcome = await updateFavoriteRows(controller, rows, favorited);
    reportBulkFavoriteOutcome({
      controller,
      copy,
      favorited,
      outcome,
      rows,
      wasFavorited,
    });
    return outcome;
  } catch {
    toast.error(copy.failed);
    return null;
  }
}

function reportBulkFavoriteOutcome<Row extends { id: string }>({
  controller,
  copy,
  favorited,
  outcome,
  rows,
  wasFavorited,
}: {
  controller: BulkFavoriteController<Row>;
  copy: BulkFavoriteCopy;
  favorited: boolean;
  outcome: BulkFavoriteOutcome;
  rows: readonly Row[];
  wasFavorited: ReadonlySet<string>;
}) {
  const succeededIds = new Set(outcome.succeededIds);
  const succeeded = rows.filter((row) => succeededIds.has(row.id));
  if (succeeded.length === 0) {
    toast.error(copy.failed);
    return;
  }
  const action = {
    label: "Undo",
    onClick: () => {
      restoreFavoriteRows(
        controller,
        succeeded.filter((row) => wasFavorited.has(row.id)),
        succeeded.filter((row) => !wasFavorited.has(row.id))
      ).catch(() => toast.error("Couldn't undo favorite changes"));
    },
  };
  if (outcome.failedIds.length === 0) {
    toast.success(copy.succeeded(favorited, succeeded.length), { action });
    return;
  }
  toast.warning(
    copy.partial(favorited, succeeded.length, outcome.failedIds.length),
    { action }
  );
}

async function restoreFavoriteRows<Row extends { id: string }>(
  controller: BulkFavoriteController<Row>,
  previouslyFavorited: readonly Row[],
  previouslyUnfavorited: readonly Row[]
) {
  const restored = await updateFavoriteRows(
    controller,
    previouslyFavorited,
    true
  );
  const cleared = await updateFavoriteRows(
    controller,
    previouslyUnfavorited,
    false
  );
  if (restored.failedIds.length > 0 || cleared.failedIds.length > 0) {
    throw new Error("Favorite undo was refused");
  }
}

async function updateFavoriteRows<Row extends { id: string }>(
  controller: BulkFavoriteController<Row>,
  rows: readonly Row[],
  favorited: boolean
): Promise<BulkFavoriteOutcome> {
  if (rows.length === 0 || !controller.onBulkChange) {
    return EMPTY_BULK_FAVORITE_OUTCOME;
  }
  const outcome = await controller.onBulkChange(rows, favorited);
  return outcome ?? { failedIds: [], succeededIds: rows.map((row) => row.id) };
}

const EMPTY_BULK_FAVORITE_OUTCOME: BulkFavoriteOutcome = {
  failedIds: [],
  succeededIds: [],
};
