import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { Project as PrismaProject } from "@repo/database";
import { customFieldChanges } from "@/lib/operation-receipts/changed-fields";
import type { OperationReceiptWrite } from "@/lib/operation-receipts/operation-receipt-writer";

export const PROJECT_UPDATE_FIELDS = [
  "name",
  "description",
  "priority",
  "status",
  "assigneeId",
  "targetDate",
  "settings",
  "codebaseSummary",
  "lastIndexedAt",
] as const satisfies readonly (keyof PrismaProject)[];

export const PROJECT_TEAMS_CHANGED_FIELD = "teamIds";

export const PROJECT_UPDATE_SELECT = {
  name: true,
  description: true,
  priority: true,
  status: true,
  assigneeId: true,
  targetDate: true,
  settings: true,
  codebaseSummary: true,
  lastIndexedAt: true,
} as const satisfies Record<(typeof PROJECT_UPDATE_FIELDS)[number], true>;

export function projectUpdateReceiptWrite(
  changedFields: readonly string[],
  movedCustomFieldIds: readonly string[]
): OperationReceiptWrite {
  const moved = [...changedFields, ...customFieldChanges(movedCustomFieldIds)];
  return {
    operationKind: OperationKind.ProjectWrite,
    outcome:
      moved.length > 0
        ? OperationReceiptOutcome.Committed
        : OperationReceiptOutcome.NoOp,
    changedFields: moved,
  };
}
