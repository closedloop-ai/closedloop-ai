import {
  type SyncLaneId as SyncLaneIdType,
  SyncLaneId as SyncLaneIdValue,
  SYNC_LANE_IDS as syncLaneIds,
} from "./sync-lane-id.js";

export const SyncLaneId = SyncLaneIdValue;
export type SyncLaneId = SyncLaneIdType;
export const SYNC_LANE_IDS = syncLaneIds;

export const SyncLaneDrainState = {
  NeverStarted: "never_started",
  IdleNotRunning: "idle_not_running",
  Draining: "draining",
  DrainedWithDeadLetters: "drained_with_dead_letters",
  RemainingUnknown: "remaining_unknown",
  Drained: "drained",
} as const;
export type SyncLaneDrainState =
  (typeof SyncLaneDrainState)[keyof typeof SyncLaneDrainState];

export const OldestPendingBasis = {
  PendingSince: "pending_since",
  EnqueuedAt: "enqueued_at",
  LastStateChange: "last_state_change",
  NoPerItemTimestamp: "no_per_item_timestamp",
} as const;
export type OldestPendingBasis =
  (typeof OldestPendingBasis)[keyof typeof OldestPendingBasis];

export const SyncLaneDeadLetteredBasis = {
  QueueStatusCount: "queue_status_count",
  AbandonedIdLedger: "abandoned_id_ledger",
  NoDeadLetterState: "no_dead_letter_state",
  Unmeasured: "unmeasured",
} as const;
export type SyncLaneDeadLetteredBasis =
  (typeof SyncLaneDeadLetteredBasis)[keyof typeof SyncLaneDeadLetteredBasis];

export const SyncLaneRemainderBasis = {
  Counted: "counted",
  Unqueried: "unqueried",
} as const;
export type SyncLaneRemainderBasis =
  (typeof SyncLaneRemainderBasis)[keyof typeof SyncLaneRemainderBasis];

const REMAINDER_IS_MEASURED: Record<SyncLaneRemainderBasis, boolean> = {
  [SyncLaneRemainderBasis.Counted]: true,
  [SyncLaneRemainderBasis.Unqueried]: false,
};

export function remainderIsMeasured(basis: SyncLaneRemainderBasis): boolean {
  return REMAINDER_IS_MEASURED[basis] === true;
}

export type SyncLaneBurndown = {
  lane: SyncLaneId;
  state: SyncLaneDrainState;
  itemsRemaining: number | null;
  itemsRemainingIsLowerBound: boolean;
  readyItemsRemaining: number | null;
  unmeasuredRows: number;
  bytesRemaining: number | null;
  chunksRemaining: number | null;
  deadLetteredCount: number;
  deadLetteredBasis: SyncLaneDeadLetteredBasis;
  remainderBasis: SyncLaneRemainderBasis;
  resumeBlocked: boolean;
  oldestPendingSinceIso: string | null;
  oldestPendingBasis: OldestPendingBasis;
  oldestPendingAgeMs: number | null;
  tracksDurableCursor: boolean;
  durableCursorValue: string | null;
  durableCursorWrittenAtIso: string | null;
  durableCursorAgeMs: number | null;
  cursorBoundaryValue?: string | null;
  workCompletedSincePrevious: number | null;
  bytesSentSincePrevious: number | null;
  queueRowsClearedSincePrevious?: number | null;
  parkedCount?: number | null;
  withheldCount?: number | null;
};

export type SyncBurndownSnapshot = {
  sampledAtIso: string;
  lanes: readonly SyncLaneBurndown[];
};

export type LaneDrainStateInput = {
  started: boolean;
  gateOpen: boolean;
  resumeBlocked: boolean;
  itemsRemaining: number | null;
  deadLetteredCount: number;
  deadLetteredBasis: SyncLaneDeadLetteredBasis | null;
  unmeasuredRows: number;
};

export function classifyLaneDrainState(
  input: LaneDrainStateInput
): SyncLaneDrainState {
  if (!input.started) {
    return SyncLaneDrainState.NeverStarted;
  }
  if (!input.gateOpen) {
    return SyncLaneDrainState.IdleNotRunning;
  }
  if ((input.itemsRemaining ?? 0) > 0) {
    return SyncLaneDrainState.Draining;
  }
  if (input.resumeBlocked) {
    return SyncLaneDrainState.RemainingUnknown;
  }
  if (input.deadLetteredBasis === SyncLaneDeadLetteredBasis.Unmeasured) {
    return SyncLaneDrainState.RemainingUnknown;
  }
  if (input.deadLetteredCount > 0) {
    return SyncLaneDrainState.DrainedWithDeadLetters;
  }
  if (input.itemsRemaining === null || input.unmeasuredRows > 0) {
    return SyncLaneDrainState.RemainingUnknown;
  }
  return SyncLaneDrainState.Drained;
}

export function isLaneFullySynced(lane: SyncLaneBurndown): boolean {
  return lane.state === SyncLaneDrainState.Drained;
}

export function areAllLanesFullySynced(
  lanes: readonly SyncLaneBurndown[]
): boolean {
  return lanes.length > 0 && lanes.every(isLaneFullySynced);
}

export function detectCursorStall(input: {
  previous: SyncLaneBurndown | null;
  current: SyncLaneBurndown;
}): boolean {
  return classifyCursorStall(input) === CursorStallVerdict.Stalled;
}

function drainedQueueSincePrevious(
  previous: SyncLaneBurndown,
  current: SyncLaneBurndown
): boolean {
  if (previous.itemsRemaining === null || current.itemsRemaining === null) {
    return false;
  }
  return current.itemsRemaining < previous.itemsRemaining;
}

function clearedRowsPastCursorBoundary(
  previous: SyncLaneBurndown,
  current: SyncLaneBurndown
): boolean {
  const cleared = current.queueRowsClearedSincePrevious;
  if (
    !(
      typeof cleared === "number" &&
      Number.isSafeInteger(cleared) &&
      cleared > 0
    )
  ) {
    return false;
  }
  const before = previous.cursorBoundaryValue;
  const after = current.cursorBoundaryValue;
  if (typeof before !== "string" || typeof after !== "string") {
    return false;
  }
  return after > before;
}

export function formatBurndownBytes(bytes: number | null): string {
  if (bytes === null) {
    return "unknown";
  }
  if (bytes < 1024) {
    return `${bytes}B`;
  }
  const kib = bytes / 1024;
  if (kib < 1024) {
    return `${kib.toFixed(1)}KiB`;
  }
  const mib = kib / 1024;
  if (mib < 1024) {
    return `${mib.toFixed(1)}MiB`;
  }
  return `${(mib / 1024).toFixed(2)}GiB`;
}

export function formatBurndownAge(ageMs: number | null): string {
  if (ageMs === null) {
    return "n/a";
  }
  const seconds = Math.max(0, Math.round(ageMs / 1000));
  if (seconds < 60) {
    return `${seconds}s`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 48) {
    return `${hours}h`;
  }
  return `${Math.floor(hours / 24)}d`;
}

function formatCount(value: number | null): string {
  return value === null ? "n/a" : String(value);
}

function formatItemsRemaining(lane: SyncLaneBurndown): string {
  if (lane.itemsRemaining === null) {
    return "n/a";
  }
  return lane.itemsRemainingIsLowerBound
    ? `>=${lane.itemsRemaining}`
    : String(lane.itemsRemaining);
}

function formatCursorPosition(lane: SyncLaneBurndown): string {
  if (!lane.tracksDurableCursor) {
    return "n/a";
  }
  return lane.durableCursorValue ?? "none";
}

function formatOldestPending(lane: SyncLaneBurndown): string {
  if (!laneMeasuresOldestPendingAge(lane)) {
    return "n/a";
  }
  if (lane.oldestPendingAgeMs !== null) {
    return formatBurndownAge(lane.oldestPendingAgeMs);
  }
  return laneMeasuredAnEmptyQueue(lane) ? "none" : "n/a";
}

export function formatLaneBurndownLine(lane: SyncLaneBurndown): string {
  const parts = [
    `[${lane.lane}] ${lane.state}`,
    `items=${formatItemsRemaining(lane)}`,
    `chunks=${formatCount(lane.chunksRemaining)}`,
    `bytes=${formatBurndownBytes(lane.bytesRemaining)}`,
    `deadLettered=${lane.deadLetteredCount} (${lane.deadLetteredBasis})`,
    `unmeasured=${lane.unmeasuredRows}`,
    `oldestPending=${formatOldestPending(lane)} (${lane.oldestPendingBasis})`,
    `cursor=${formatCursorPosition(lane)} age=${formatBurndownAge(lane.durableCursorAgeMs)}`,
    `sinceLastPass: done=${formatCount(lane.workCompletedSincePrevious)} sent=${formatBurndownBytes(lane.bytesSentSincePrevious)}`,
  ];
  if ((lane.parkedCount ?? 0) > 0) {
    parts.push(`parked=${lane.parkedCount}`);
  }
  if ((lane.withheldCount ?? 0) > 0) {
    parts.push(`withheld=${lane.withheldCount}`);
  }
  return parts.join(" ");
}

export function formatLaneFullySyncedLine(lane: SyncLaneBurndown): string {
  return `[${lane.lane}] fully synced to cloud — 0 remaining, 0 dead-lettered (${lane.deadLetteredBasis})`;
}

export function formatLaneDrainedWithDeadLettersLine(
  lane: SyncLaneBurndown
): string {
  return `[${lane.lane}] NOT fully synced — queue empty but ${lane.deadLetteredCount} item(s) were dead-lettered (${lane.deadLetteredBasis} at this sample; gave up, not caught up)`;
}

export function formatLaneRemainingUnknownLine(lane: SyncLaneBurndown): string {
  return `[${lane.lane}] NOT reported as fully synced — nothing known outstanding, but ${laneRemainingUnknownCause(lane)}, so "caught up" cannot be established`;
}

function laneRemainingUnknownCause(lane: SyncLaneBurndown): string {
  if (lane.resumeBlocked) {
    return "its once-per-identity resume read is failing, so every pass is abandoned before it can enqueue";
  }
  if (!remainderIsMeasured(lane.remainderBasis)) {
    return "it had no source key this sample, so the store never queried its queue";
  }
  if (lane.unmeasuredRows > 0) {
    return `${lane.unmeasuredRows} row(s) carry a status this build cannot classify`;
  }
  return "this lane exposes no measurable remainder";
}

export function formatAllLanesVerdictLine(
  lanes: readonly SyncLaneBurndown[]
): string {
  if (areAllLanesFullySynced(lanes)) {
    return `[sync-burndown] ALL LANES FULLY SYNCED to cloud (${lanes.length} lane(s), 0 remaining, 0 dead-lettered)`;
  }
  const blockers = lanes
    .filter((lane) => !isLaneFullySynced(lane))
    .map((lane) => `${lane.lane}=${lane.state}`)
    .join(" ");
  return `[sync-burndown] not fully synced — ${blockers}`;
}

export function formatCursorStallLine(lane: SyncLaneBurndown): string {
  const cursor = lane.durableCursorValue ?? "none";
  return `[${lane.lane}] DURABLE CURSOR NOT ADVANCING — completed ${formatCount(lane.workCompletedSincePrevious)} unit(s) since the last pass while the persisted cursor stayed at ${cursor} (written ${formatBurndownAge(lane.durableCursorAgeMs)} ago). Uploads are succeeding but progress is not being recorded; a restart will re-walk from the stale position.`;
}

export const SyncLaneStallKind = {
  CursorFrozen: "cursor_frozen",
  NoProgress: "no_progress",
  GateShutWithBacklog: "gate_shut_with_backlog",
  ResumeReadFailed: "resume_read_failed",
} as const;
export type SyncLaneStallKind =
  (typeof SyncLaneStallKind)[keyof typeof SyncLaneStallKind];

export const NO_PROGRESS_STALL_SAMPLES = 3;

export function detectNoProgressStall(input: {
  previous: SyncLaneBurndown | null;
  current: SyncLaneBurndown;
  consecutiveZeroWorkSamples: number;
}): boolean {
  const { previous, current } = input;
  if (!previous || previous.lane !== current.lane) {
    return false;
  }
  if (
    previous.state !== SyncLaneDrainState.Draining ||
    current.state !== SyncLaneDrainState.Draining
  ) {
    return false;
  }
  if ((current.workCompletedSincePrevious ?? 0) > 0) {
    return false;
  }
  if (zeroWorkExemptionFor(previous, current) !== ZeroWorkExemption.None) {
    return false;
  }
  return input.consecutiveZeroWorkSamples >= NO_PROGRESS_STALL_SAMPLES;
}

function madeDurableProgressSincePrevious(
  previous: SyncLaneBurndown,
  current: SyncLaneBurndown
): boolean {
  if (drainedQueueSincePrevious(previous, current)) {
    return true;
  }
  if (previous.bytesRemaining === null || current.bytesRemaining === null) {
    return false;
  }
  return current.bytesRemaining < previous.bytesRemaining;
}

export function formatNoProgressStallLine(lane: SyncLaneBurndown): string {
  const remaining =
    lane.itemsRemaining === null ? "unknown" : formatCount(lane.itemsRemaining);
  const bound = lane.itemsRemainingIsLowerBound ? ">=" : "";
  return `[${lane.lane}] LANE NOT DRAINING — running with ${bound}${remaining} item(s) still owed and 0 unit(s) completed across ${NO_PROGRESS_STALL_SAMPLES} consecutive samples. The queue is not being worked; local data is not reaching the cloud.`;
}

export const ZeroWorkExemption = {
  None: "none",
  DeferredBackoff: "deferred_backoff",
  DurableProgress: "durable_progress",
} as const;
export type ZeroWorkExemption =
  (typeof ZeroWorkExemption)[keyof typeof ZeroWorkExemption];

export function zeroWorkExemptionFor(
  previous: SyncLaneBurndown | null,
  current: SyncLaneBurndown
): ZeroWorkExemption {
  if (current.readyItemsRemaining === 0) {
    return ZeroWorkExemption.DeferredBackoff;
  }
  if (!previous || previous.lane !== current.lane) {
    return ZeroWorkExemption.None;
  }
  if (madeDurableProgressSincePrevious(previous, current)) {
    return ZeroWorkExemption.DurableProgress;
  }
  return ZeroWorkExemption.None;
}

export const ZERO_WORK_EXEMPTION_RE_ARMS_TALLY: Record<
  ZeroWorkExemption,
  boolean
> = {
  [ZeroWorkExemption.None]: false,
  [ZeroWorkExemption.DeferredBackoff]: true,
  [ZeroWorkExemption.DurableProgress]: false,
};

export const GATE_SHUT_STALL_SAMPLES = 3;

export function laneIsNotDelivering(state: SyncLaneDrainState): boolean {
  return (
    state === SyncLaneDrainState.NeverStarted ||
    state === SyncLaneDrainState.IdleNotRunning
  );
}

export function detectGatedBacklogStall(input: {
  previous: SyncLaneBurndown | null;
  current: SyncLaneBurndown;
  deliveryConsented: boolean;
  consecutiveGatedSamples: number;
}): boolean {
  if (!input.deliveryConsented) {
    return false;
  }
  const { previous, current } = input;
  if (!previous || previous.lane !== current.lane) {
    return false;
  }
  if (
    !(laneIsNotDelivering(previous.state) && laneIsNotDelivering(current.state))
  ) {
    return false;
  }
  if (current.itemsRemaining === null || current.itemsRemaining <= 0) {
    return false;
  }
  return input.consecutiveGatedSamples >= GATE_SHUT_STALL_SAMPLES;
}

export function formatGatedBacklogStallLine(lane: SyncLaneBurndown): string {
  const remaining =
    lane.itemsRemaining === null ? "unknown" : formatCount(lane.itemsRemaining);
  const bound = lane.itemsRemainingIsLowerBound ? ">=" : "";
  return `[${lane.lane}] LANE GATE SHUT — this machine is consented to deliver, but the lane is not running and ${bound}${remaining} item(s) have been owed across ${GATE_SHUT_STALL_SAMPLES} consecutive samples. Local data is not reaching the cloud.`;
}

export function laneResumeReadIsBlocked(lane: SyncLaneBurndown): boolean {
  return lane.resumeBlocked && !laneIsNotDelivering(lane.state);
}

export function detectResumeBlockedStall(input: {
  current: SyncLaneBurndown;
  consecutiveResumeBlockedSamples: number;
}): boolean {
  if (!laneResumeReadIsBlocked(input.current)) {
    return false;
  }
  return input.consecutiveResumeBlockedSamples >= NO_PROGRESS_STALL_SAMPLES;
}

export function formatResumeBlockedStallLine(lane: SyncLaneBurndown): string {
  return `[${lane.lane}] RESUME READ FAILING — the lane is running, but its once-per-identity resume read has failed across ${NO_PROGRESS_STALL_SAMPLES} consecutive samples, so every pass is abandoned before it can enqueue. The measured remainder (items=${formatItemsRemaining(lane)}) is not evidence of anything. Local data is not reaching the cloud — a durable read is failing, so check for an unapplied desktop migration.`;
}

export function isLaneMeasured(lane: SyncLaneBurndown): boolean {
  return lane.deadLetteredBasis !== SyncLaneDeadLetteredBasis.Unmeasured;
}

export function laneMeasuredAnEmptyQueue(lane: SyncLaneBurndown): boolean {
  return (
    laneMeasuresOldestPendingAge(lane) &&
    !lane.resumeBlocked &&
    lane.itemsRemaining === 0 &&
    lane.unmeasuredRows === 0 &&
    lane.oldestPendingSinceIso === null
  );
}

export function laneMeasuresOldestPendingAge(lane: SyncLaneBurndown): boolean {
  return lane.oldestPendingBasis !== OldestPendingBasis.NoPerItemTimestamp;
}

export function isSyncLaneId(value: string): value is SyncLaneId {
  return Object.values(SyncLaneId).some((lane) => lane === value);
}

export const CursorStallVerdict = {
  Clear: "clear",
  Stalled: "stalled",
  SteadyDrain: "steady_drain",
} as const;
export type CursorStallVerdict =
  (typeof CursorStallVerdict)[keyof typeof CursorStallVerdict];

export function classifyCursorStall(input: {
  previous: SyncLaneBurndown | null;
  current: SyncLaneBurndown;
}): CursorStallVerdict {
  const { previous, current } = input;
  if (!previous || previous.lane !== current.lane) {
    return CursorStallVerdict.Clear;
  }
  if (!current.tracksDurableCursor) {
    return CursorStallVerdict.Clear;
  }
  if ((current.workCompletedSincePrevious ?? 0) <= 0) {
    return CursorStallVerdict.Clear;
  }
  if (drainedQueueSincePrevious(previous, current)) {
    return CursorStallVerdict.Clear;
  }
  if (
    previous.durableCursorWrittenAtIso === null &&
    current.durableCursorWrittenAtIso === null
  ) {
    return CursorStallVerdict.Stalled;
  }
  if (previous.durableCursorValue !== current.durableCursorValue) {
    return CursorStallVerdict.Clear;
  }
  return clearedRowsPastCursorBoundary(previous, current)
    ? CursorStallVerdict.SteadyDrain
    : CursorStallVerdict.Stalled;
}
