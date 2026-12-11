import type { AuditAction } from "@repo/api/src/types/audit";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import {
  EmissionRollupCause,
  FixedWindowEmissionThrottle,
} from "./fixed-window-emission-throttle";

export const AUDIT_OUTBOX_ENQUEUE_FAILED_EVENT = "audit_outbox_enqueue_failed";

export type AuditOutboxEnqueueFailure = {
  organizationId: string;
  action: AuditAction;
  count?: number;
  error: unknown;
};

type EnqueueFailureKeyParts = {
  organizationId: string;
  action: AuditAction;
};

const KEY_DELIMITER = "|";

function emitEnqueueFailureRollup(
  parts: EnqueueFailureKeyParts,
  suppressedCount: number,
  cause: EmissionRollupCause
): void {
  try {
    log.error(AUDIT_OUTBOX_ENQUEUE_FAILED_EVENT, {
      organizationId: parts.organizationId,
      action: parts.action,
      occurrences: suppressedCount,
      rollupCause: cause,
    });
  } catch {}
}

const enqueueFailureThrottle =
  new FixedWindowEmissionThrottle<EnqueueFailureKeyParts>({
    onFlush: emitEnqueueFailureRollup,
  });

export function reportAuditOutboxEnqueueFailure(
  failure: AuditOutboxEnqueueFailure
): void {
  try {
    const parts: EnqueueFailureKeyParts = {
      organizationId: failure.organizationId,
      action: failure.action,
    };
    const occurrences = failure.count ?? 1;
    const decision = enqueueFailureThrottle.recordOccurrences(
      `${failure.organizationId}${KEY_DELIMITER}${failure.action}`,
      parts,
      Date.now(),
      occurrences
    );

    if (decision.flushedSuppressedCount > 0) {
      emitEnqueueFailureRollup(
        parts,
        decision.flushedSuppressedCount,
        EmissionRollupCause.Window
      );
    }

    if (!decision.emit) {
      return;
    }

    log.error(AUDIT_OUTBOX_ENQUEUE_FAILED_EVENT, {
      organizationId: failure.organizationId,
      action: failure.action,
      ...(failure.count === undefined ? {} : { count: failure.count }),
      error: parseError(failure.error),
      occurrences,
    });
  } catch {}
}

export function clearAuditOutboxEnqueueFailureThrottle(): void {
  enqueueFailureThrottle.clear();
}
