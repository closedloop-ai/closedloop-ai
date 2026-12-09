import type { OperationReceiptRecorder } from "@/lib/operation-receipts/operation-receipt-recorder";
import { onboardingReceiptWrite } from "../onboarding-receipt";
import {
  type GuidedTransitionAcceptance,
  GuidedTransitionOutcome,
} from "./transition-service";

export async function recordReplayedTransitionReceipt(
  acceptance: GuidedTransitionAcceptance,
  receipts: OperationReceiptRecorder
): Promise<void> {
  if (acceptance.outcome === GuidedTransitionOutcome.Replayed) {
    await receipts.recordStandalone(onboardingReceiptWrite({ changed: false }));
  }
}
