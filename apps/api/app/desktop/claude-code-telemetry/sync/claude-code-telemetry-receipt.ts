import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { DesktopClaudeCodeTelemetrySyncResponse } from "@repo/api/src/types/desktop-claude-code-telemetry-sync";
import type { OperationReceiptWrite } from "@/lib/operation-receipts/operation-receipt-writer";

export function claudeCodeTelemetryReceiptWrite(
  written: DesktopClaudeCodeTelemetrySyncResponse
): OperationReceiptWrite {
  const wroteSession =
    written.accepted && written.externalSessionId !== undefined;
  const wroteCounters = (written.dropCountersRecorded ?? 0) > 0;
  return {
    operationKind: OperationKind.Telemetry,
    outcome:
      wroteSession || wroteCounters
        ? OperationReceiptOutcome.Committed
        : OperationReceiptOutcome.NoOp,
  };
}
