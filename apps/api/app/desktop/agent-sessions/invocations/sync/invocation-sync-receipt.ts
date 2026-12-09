import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { IngestAgentComponentInvocationPartResult } from "@/app/agent-sessions/service/component-invocations";
import type { OperationReceiptWrite } from "@/lib/operation-receipts/operation-receipt-writer";

export function invocationSyncReceiptWrite(
  ingested: IngestAgentComponentInvocationPartResult
): OperationReceiptWrite {
  return {
    operationKind: OperationKind.DesktopSync,
    outcome: ingested.ok
      ? OperationReceiptOutcome.Committed
      : OperationReceiptOutcome.NoOp,
  };
}
