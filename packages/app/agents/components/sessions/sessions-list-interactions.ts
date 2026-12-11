import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import type {
  BulkFavoriteOutcome,
  BulkFavoriteReport,
} from "@repo/app/shared/bulk-actions/bulk-favorite-change";

export type SessionsBulkFavoriteOutcome = BulkFavoriteOutcome;

export type SessionsBulkFavoriteReport = BulkFavoriteReport;

export type SessionsFavoriteController = {
  favoriteIds: ReadonlySet<string>;
  isUnavailable?: boolean;
  onChange: (row: SessionTableRow, favorited: boolean) => void;
  pendingIds?: ReadonlySet<string>;
  onBulkChange?: (
    rows: readonly SessionTableRow[],
    favorited: boolean
  ) => Promise<SessionsBulkFavoriteReport> | SessionsBulkFavoriteReport;
};

export type SessionsGroupDropController = {
  canMove: (fieldId: string) => boolean;
  onMove: (
    row: SessionTableRow,
    fieldId: string,
    value: string,
    canonicalValue?: string
  ) => Promise<void> | void;
};

export type SessionsInlineCreateContext = {
  groupKey?: string;
};

export type SessionsInlineCreateController = {
  label?: string;
  placeholder?: string;
  onCreate: (
    name: string,
    context: SessionsInlineCreateContext
  ) => Promise<void> | void;
};

export function toSessionsBulkFavoriteOutcome(
  rows: readonly { id: string }[],
  results: readonly PromiseSettledResult<unknown>[]
): SessionsBulkFavoriteOutcome {
  const succeededIds: string[] = [];
  const failedIds: string[] = [];
  for (const [index, row] of rows.entries()) {
    if (results[index]?.status === "fulfilled") {
      succeededIds.push(row.id);
    } else {
      failedIds.push(row.id);
    }
  }
  return { failedIds, succeededIds };
}
