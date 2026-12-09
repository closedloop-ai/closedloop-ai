import { userScopedViewStateKey } from "../../lib/org-scoped-view-state-key";
import { SHARED_WINDOW_REMEMBERED_VIEW } from "../../lib/shared-window-remembered-view";
import { ownRecordKey } from "../remembered-view-record-key";

export function sharedWindowRecordKey(
  surface: string,
  userId?: string
): string {
  const base = `${SHARED_WINDOW_REMEMBERED_VIEW.keyPrefix}${surface}`;
  return ownRecordKey(
    userId === undefined ? base : userScopedViewStateKey(base, userId)
  );
}
