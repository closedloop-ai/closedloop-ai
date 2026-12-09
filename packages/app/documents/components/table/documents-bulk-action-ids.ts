import type { TableBulkActionDescriptor } from "@repo/design-system/components/ui/table-bulk-actions";
import {
  BULK_REMOVE_TAG_ACTION_ID,
  BULK_TAG_ACTION_ID,
} from "../../../tags/lib/bulk-tag-labels";
import { BULK_PRIORITY_ACTION_ID } from "./bulk-priority-picker";
import { BULK_STATUS_ACTION_ID } from "./bulk-status-picker";

export const DocumentsBulkActionId = {
  ChangeStatus: BULK_STATUS_ACTION_ID,
  ChangePriority: BULK_PRIORITY_ACTION_ID,
  AddTag: BULK_TAG_ACTION_ID,
  RemoveTag: BULK_REMOVE_TAG_ACTION_ID,
} as const;
export type DocumentsBulkActionId =
  (typeof DocumentsBulkActionId)[keyof typeof DocumentsBulkActionId];

export type DocumentsBulkActionDescriptor = TableBulkActionDescriptor & {
  id: DocumentsBulkActionId;
};
