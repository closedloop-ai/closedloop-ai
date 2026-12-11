import { Observability } from "./observability.js";
import type {
  DbHostRejectedReplyOp,
  TelemetryCategory,
  TelemetryTraceContext,
} from "./telemetry-protocol.js";

export const DB_HOST_REPLY_REJECTED_CATEGORY: TelemetryCategory =
  "desktop.db_host.reply_rejected";

export function reportRejectedDbHostReply(input: {
  op: DbHostRejectedReplyOp;
}): void {
  const { op } = input;
  if (!claimMonitoredRejectionSlot(op)) {
    return;
  }
  const message = `db-host reply boundary: refused the child's reply to ${op} because it did not match this build's schema for that op; the caller degraded to its "not established" answer`;
  const trace: TelemetryTraceContext = {};
  Observability.getTelemetryEmitter().emit({
    severity: "error",
    category: DB_HOST_REPLY_REJECTED_CATEGORY,
    message,
    trace,
    diagnostics: { dbHostReplyRejected: { op } },
  });
}

export const DB_HOST_REPLY_REJECTION_THROTTLE_MS = 5 * 60 * 1000;

const lastMonitoredRejectionMsByOp = new Map<DbHostRejectedReplyOp, number>();

function claimMonitoredRejectionSlot(op: DbHostRejectedReplyOp): boolean {
  const nowMs = Date.now();
  const lastMs = lastMonitoredRejectionMsByOp.get(op);
  if (lastMs !== undefined) {
    const elapsedMs = nowMs - lastMs;
    if (elapsedMs >= 0 && elapsedMs < DB_HOST_REPLY_REJECTION_THROTTLE_MS) {
      return false;
    }
  }
  lastMonitoredRejectionMsByOp.set(op, nowMs);
  return true;
}

export function resetDbHostReplyRejectionThrottle(): void {
  lastMonitoredRejectionMsByOp.clear();
}
