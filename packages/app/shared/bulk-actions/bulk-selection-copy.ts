export const BULK_SELECTION_CHANGED_MESSAGE =
  "Could not update all items because the selection changed. Refresh and try again.";

export function bulkFieldUpdatedMessage(count: number, label: string): string {
  return `Updated ${count} ${count === 1 ? "item" : "items"} to ${label}`;
}

export function bulkFieldPartialMessage(
  applied: number,
  failed: number,
  label: string
): string {
  return `Updated ${applied} of ${applied + failed} items to ${label}. ${failed} failed.`;
}

export function bulkFavoriteMessage(favorite: boolean, count: number): string {
  return `${favoriteVerb(favorite)} favorites for ${count} ${count === 1 ? "item" : "items"}`;
}

export function bulkFavoritePartialMessage(
  favorite: boolean,
  applied: number,
  failed: number
): string {
  return `${favoriteVerb(favorite)} favorites for ${applied} of ${applied + failed} items. ${failed} failed.`;
}

export const BULK_FAVORITE_FAILED_MESSAGE = "Couldn't update favorite items";

export const BULK_UNDO_LABEL = "Undo";

function favoriteVerb(favorite: boolean): string {
  return favorite ? "Added to" : "Removed from";
}

export const BULK_PRIORITY_ACTION_LABEL = "Change Priority";
export const BULK_STATUS_ACTION_LABEL = "Change Status";
export const BULK_OWNER_ACTION_LABEL = "Assign owner";

export const BULK_REORDER_ACTION_LABEL = "Reorder";
export const BULK_NEST_ACTION_LABEL = "Nest";

export function bulkGroupPairLabel(outer: string, sub: string): string {
  return `${outer}, ${sub}`;
}
