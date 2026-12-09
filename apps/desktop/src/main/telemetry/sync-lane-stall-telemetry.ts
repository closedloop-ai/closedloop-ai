import { SyncLane } from "@closedloop-ai/telemetry-contract/sync";
import {
  SyncLaneDeadLetteredBasis,
  SyncLaneStallKind,
} from "../../shared/sync-burndown-contract.js";
import { buildDesktopClientVersionTrace } from "./desktop-client-version.js";
import { Observability } from "./observability.js";
import {
  SYNC_LANE_STALL_UNKNOWN,
  type SyncLaneStallDiagnostics,
} from "./telemetry-protocol.js";

export type SyncLaneStallTelemetryInput = {
  lane: string;
  workCompletedSincePrevious: number;
  durableCursorAgeMs: number | null;
  deadLetteredCount: number;
  deadLetteredBasis?: string;
  kind?: string;
  itemsRemaining?: number | null;
  itemsRemainingIsLowerBound?: boolean;
  queueRowsClearedSincePrevious?: number | null;
};

function describeCursorAge(durableCursorAgeMs: number | null): string {
  if (durableCursorAgeMs === null) {
    return "never persisted";
  }
  return `${Math.round(durableCursorAgeMs / 1000)}s stale`;
}

export function reportSyncLaneStall(input: SyncLaneStallTelemetryInput): void {
  const trace = buildDesktopClientVersionTrace();
  Observability.getTelemetryEmitter().emit({
    severity: "error",
    category: "sync.durable_cursor.stalled",
    message: describeStall(input),
    diagnostics: { syncLaneStall: buildStallDiagnostics(input) },
    trace,
  });
}

function buildStallDiagnostics(
  input: SyncLaneStallTelemetryInput
): SyncLaneStallDiagnostics {
  const diagnostics: SyncLaneStallDiagnostics = {
    lane: resolveStallLane(input.lane),
    kind: resolveStallKind(input.kind),
    workCompletedSincePrevious: input.workCompletedSincePrevious,
    deadLetteredCount: input.deadLetteredCount,
  };
  const deadLetteredBasis = resolveDeadLetteredBasis(input.deadLetteredBasis);
  if (deadLetteredBasis !== null) {
    diagnostics.deadLetteredBasis = deadLetteredBasis;
  }
  if (input.durableCursorAgeMs !== null) {
    diagnostics.durableCursorAgeMs = input.durableCursorAgeMs;
  }
  if (typeof input.queueRowsClearedSincePrevious === "number") {
    diagnostics.queueRowsClearedSincePrevious =
      input.queueRowsClearedSincePrevious;
  }
  if (typeof input.itemsRemaining === "number") {
    diagnostics.itemsRemaining = input.itemsRemaining;
    diagnostics.itemsRemainingIsLowerBound =
      input.itemsRemainingIsLowerBound ?? false;
  }
  return diagnostics;
}

function narrowToClosedSet<T extends string>(
  vocabulary: Record<string, T>,
  reported: string | undefined
): T | null {
  for (const value of Object.values(vocabulary)) {
    if (value === reported) {
      return value;
    }
  }
  return null;
}

function resolveStallLane(
  lane: string
): SyncLane | typeof SYNC_LANE_STALL_UNKNOWN {
  return narrowToClosedSet(SyncLane, lane) ?? SYNC_LANE_STALL_UNKNOWN;
}

function resolveStallKind(kind: string | undefined): SyncLaneStallKind {
  return (
    narrowToClosedSet(SyncLaneStallKind, kind) ?? SyncLaneStallKind.CursorFrozen
  );
}

function resolveDeadLetteredBasis(
  basis: string | undefined
): SyncLaneDeadLetteredBasis | null {
  return narrowToClosedSet(SyncLaneDeadLetteredBasis, basis);
}

function describeDeadLettered(
  count: number,
  basis: string | undefined
): string {
  const resolved = resolveDeadLetteredBasis(basis);
  if (resolved === SyncLaneDeadLetteredBasis.NoDeadLetterState) {
    return "no dead-letter state on this lane";
  }
  if (resolved === SyncLaneDeadLetteredBasis.Unmeasured) {
    return "dead-lettered not measured this sample";
  }
  const source = describeDeadLetteredSource(resolved);
  return `${count} dead-lettered right now (${source}, not a cumulative loss total)`;
}

function describeDeadLetteredSource(
  basis: SyncLaneDeadLetteredBasis | null
): string {
  if (basis === SyncLaneDeadLetteredBasis.AbandonedIdLedger) {
    return "durable abandoned-id ledger";
  }
  if (basis === SyncLaneDeadLetteredBasis.QueueStatusCount) {
    return "live queue status count";
  }
  return "basis unknown";
}

function describeItemsRemaining(
  itemsRemaining: number | null,
  isLowerBound: boolean
): string {
  if (itemsRemaining === null) {
    return "unknown";
  }
  return isLowerBound ? `>=${itemsRemaining}` : String(itemsRemaining);
}

function describeStall(input: SyncLaneStallTelemetryInput): string {
  if (input.kind === SyncLaneStallKind.NoProgress) {
    return `Sync lane ${input.lane} is running with ${describeItemsRemaining(input.itemsRemaining ?? null, input.itemsRemainingIsLowerBound ?? false)} item(s) still owed and completed 0 unit(s) across consecutive samples (${describeDeadLettered(input.deadLetteredCount, input.deadLetteredBasis)}). Local data is not reaching the cloud.`;
  }
  if (input.kind === SyncLaneStallKind.GateShutWithBacklog) {
    return `Sync lane ${input.lane} is NOT RUNNING while this machine is consented to deliver, with ${describeItemsRemaining(input.itemsRemaining ?? null, input.itemsRemainingIsLowerBound ?? false)} item(s) still owed (${describeDeadLettered(input.deadLetteredCount, input.deadLetteredBasis)}). Local data is not reaching the cloud, and the lane is not trying — check this machine's compute-target registration and credential.`;
  }
  if (input.kind === SyncLaneStallKind.ResumeReadFailed) {
    return `Sync lane ${input.lane} is RUNNING but cannot read its persisted resume state, so every pass is abandoned before it can enqueue anything. Its measured remainder of ${describeItemsRemaining(input.itemsRemaining ?? null, input.itemsRemainingIsLowerBound ?? false)} item(s) is not evidence that it is caught up (${describeDeadLettered(input.deadLetteredCount, input.deadLetteredBasis)}). Local data is not reaching the cloud — a durable read is failing, so check this machine for an unapplied desktop migration.`;
  }
  return `Sync lane ${input.lane} completed ${input.workCompletedSincePrevious} unit(s) with a durable cursor that did not advance (${describeCursorAge(input.durableCursorAgeMs)}, ${describeDeadLettered(input.deadLetteredCount, input.deadLetteredBasis)})`;
}
