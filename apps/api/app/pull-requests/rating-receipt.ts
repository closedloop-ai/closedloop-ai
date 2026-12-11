import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { OperationReceiptWrite } from "@/lib/operation-receipts/operation-receipt-writer";
import type { RatingWrite } from "./ratings-service";

export function ratingReceiptWrite(
  artifactId: string,
  written: RatingWrite
): OperationReceiptWrite {
  return {
    operationKind: OperationKind.Rate,
    outcome: written.changed
      ? OperationReceiptOutcome.Committed
      : OperationReceiptOutcome.NoOp,
    targetArtifactId: artifactId,
  };
}
