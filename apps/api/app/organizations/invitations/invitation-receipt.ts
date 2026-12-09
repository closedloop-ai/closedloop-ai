import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { InviteMembersResponse } from "@repo/api/src/types/onboarding";
import type { OperationReceiptRecorder } from "@/lib/operation-receipts/operation-receipt-recorder";

export async function recordInvitationReceipt(
  response: InviteMembersResponse,
  receipts: OperationReceiptRecorder
): Promise<void> {
  if (response.invited > 0) {
    await receipts.recordStandalone({
      operationKind: OperationKind.OrganizationWrite,
      outcome: OperationReceiptOutcome.Committed,
    });
  }
}
