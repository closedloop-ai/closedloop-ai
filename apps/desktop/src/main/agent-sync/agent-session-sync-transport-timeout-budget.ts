import type { BoundedFailureFoldConfig } from "./agent-session-sync-ack-fold.js";
import {
  MAX_CONSECUTIVE_TRANSPORT_TIMEOUTS,
  TRANSPORT_TIMEOUT_BACKOFF_MS,
} from "./agent-session-sync-backoff-policy.js";

export type TransportTimeoutFoldPolicy = Omit<
  BoundedFailureFoldConfig,
  "ids" | "syncMode" | "payloadBytes"
>;

export class TransportTimeoutBudget {
  private readonly countById = new Map<string, number>();
  private lossSinceLastAck = false;

  foldPolicy(): TransportTimeoutFoldPolicy {
    const suppressed = this.lossSinceLastAck;
    return {
      counter: this.countById,
      maxConsecutive: MAX_CONSECUTIVE_TRANSPORT_TIMEOUTS,
      reason: "transport_timeout",
      recoverable: true,
      backoffMs: TRANSPORT_TIMEOUT_BACKOFF_MS,
      recordOutboxOnDefer: false,
      countsToward: !suppressed,
      deferLabel: suppressed
        ? "transport_timeout (client abort during a known connectivity loss)"
        : "transport_timeout",
    };
  }

  noteLoss(cause: string, log: (message: string) => void): void {
    this.lossSinceLastAck = true;
    const refunded = this.countById.size;
    if (refunded === 0) {
      return;
    }
    this.countById.clear();
    log(
      `refunded the transport_timeout retry budget for ${refunded} session(s) after ${cause}; ` +
        "those client-side request aborts were lane-wide, so they must not count toward a dead-letter"
    );
  }

  noteVerifiedAck(): void {
    this.lossSinceLastAck = false;
  }

  charges(): ReadonlyMap<string, number> {
    return this.countById;
  }

  clearFor(id: string): void {
    this.countById.delete(id);
  }

  clearAll(): void {
    this.countById.clear();
    this.lossSinceLastAck = false;
  }
}
