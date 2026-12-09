import {
  LaneGiveUpSource,
  SyncLane,
  type SyncReason,
} from "@closedloop-ai/telemetry-contract/sync";
import { LaneReArmTrigger } from "../../shared/lane-give-up.js";
import { buildDesktopClientVersionTrace } from "./desktop-client-version.js";
import { Observability } from "./observability.js";
import type {
  SyncLaneGiveUpDiagnostics,
  SyncLaneReArmDiagnostics,
} from "./sync-lane-give-up-diagnostics.js";
import { canDeliverTelemetry } from "./telemetry-delivery-readiness.js";

export type SyncLaneGaveUpTelemetryInput = {
  lane: SyncLane;
  reason: SyncReason | null;
  source: LaneGiveUpSource | null;
  stalledForMs: number | null;
  itemsOwed: number | null;
  deadLetteredCount: number | null;
};

export type SyncLaneReArmedTelemetryInput = {
  lane: SyncLane;
  trigger: LaneReArmTrigger | null;
  gaveUpForMs: number | null;
};

const ANNOUNCED_GIVE_UPS = new Set<SyncLane>();

export function reportSyncLaneGaveUp(
  input: SyncLaneGaveUpTelemetryInput
): void {
  if (ANNOUNCED_GIVE_UPS.has(input.lane)) {
    return;
  }
  Observability.getTelemetryEmitter().emit({
    severity: "error",
    category: "sync.lane.gave_up",
    message: describeGiveUp(input),
    diagnostics: { syncLaneGaveUp: buildGiveUpDiagnostics(input) },
    trace: buildDesktopClientVersionTrace(),
  });
  if (canDeliverTelemetry()) {
    ANNOUNCED_GIVE_UPS.add(input.lane);
  }
}

export function reportSyncLaneReArmed(
  input: SyncLaneReArmedTelemetryInput
): void {
  if (!ANNOUNCED_GIVE_UPS.delete(input.lane)) {
    return;
  }
  Observability.getTelemetryEmitter().emit({
    severity: "info",
    category: "sync.lane.rearmed",
    message: describeReArm(input),
    diagnostics: { syncLaneReArmed: buildReArmDiagnostics(input) },
    trace: buildDesktopClientVersionTrace(),
  });
}

export function clearSyncLaneGiveUpAnnouncement(lane: SyncLane): void {
  ANNOUNCED_GIVE_UPS.delete(lane);
}

function buildGiveUpDiagnostics(
  input: SyncLaneGaveUpTelemetryInput
): SyncLaneGiveUpDiagnostics {
  const diagnostics: SyncLaneGiveUpDiagnostics = { lane: input.lane };
  if (input.reason !== null) {
    diagnostics.reason = input.reason;
  }
  if (input.source !== null) {
    diagnostics.source = input.source;
  }
  const stalledForMs = wholeCount(input.stalledForMs);
  if (stalledForMs !== null) {
    diagnostics.stalledForMs = stalledForMs;
  }
  const itemsOwed = wholeCount(input.itemsOwed);
  if (itemsOwed !== null) {
    diagnostics.itemsOwed = itemsOwed;
  }
  const deadLetteredCount = wholeCount(input.deadLetteredCount);
  if (deadLetteredCount !== null) {
    diagnostics.deadLetteredCount = deadLetteredCount;
  }
  return diagnostics;
}

function buildReArmDiagnostics(
  input: SyncLaneReArmedTelemetryInput
): SyncLaneReArmDiagnostics {
  const diagnostics: SyncLaneReArmDiagnostics = { lane: input.lane };
  if (input.trigger !== null) {
    diagnostics.trigger = input.trigger;
  }
  const gaveUpForMs = wholeCount(input.gaveUpForMs);
  if (gaveUpForMs !== null) {
    diagnostics.gaveUpForMs = gaveUpForMs;
  }
  return diagnostics;
}

function wholeCount(value: number | null): number | null {
  if (
    value === null ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > Number.MAX_SAFE_INTEGER
  ) {
    return null;
  }
  return Math.round(value);
}

function describeElapsed(ms: number | null): string {
  const safeMs = wholeCount(ms);
  if (safeMs === null) {
    return "an UNMEASURED interval";
  }
  if (safeMs < 7_200_000) {
    return `${Math.round(safeMs / 60_000)}min`;
  }
  if (safeMs < 172_800_000) {
    return `${Math.round(safeMs / 3_600_000)}h`;
  }
  return `${Math.round(safeMs / 86_400_000)}d`;
}

function describeItemsOwed(lane: SyncLane, itemsOwed: number | null): string {
  const owed = wholeCount(itemsOwed);
  if (owed !== null) {
    return `${owed} item(s) still owed and uncharged`;
  }
  if (LANE_ITEM_QUEUE[lane] === LaneItemQueue.None) {
    return "this lane keeps no item queue, so nothing is owed to count";
  }
  return "how many items are still owed is UNMEASURED";
}

function describeAbandoned(deadLetteredCount: number | null): string {
  const abandoned = wholeCount(deadLetteredCount);
  if (abandoned === null) {
    return "";
  }
  return `, ${abandoned} ABANDONED to the dead-letter ledger at this ceiling and re-drivable from it`;
}

function describeGiveUp(input: SyncLaneGaveUpTelemetryInput): string {
  const opening = `Sync lane ${input.lane} GAVE UP after ${describeElapsed(input.stalledForMs)} of unbroken environmental failure (${describeCause(input.reason)})`;
  const ledger = `(${describeItemsOwed(input.lane, input.itemsOwed)}${describeAbandoned(input.deadLetteredCount)})`;
  const charging =
    "Nothing was charged to any item: an environmental give-up is not item-attributable.";
  const shape = laneGiveUpShape(input.lane, input.source);
  if (shape === LaneGiveUpShape.Terminal) {
    return `${opening} and has stopped attempting ${ledger}. Local data is not reaching the cloud and this lane is no longer trying; it resumes only when a recovery door opens - a precondition change (sign-in, org policy, compute target) or the widening retry window. ${charging}`;
  }
  if (shape === LaneGiveUpShape.Ceiling) {
    return `${opening} ${ledger}. Local data is not reaching the cloud. This lane KEEPS ATTEMPTING on its ordinary retry cadence - the ceiling abandoned the rows whose own clocks expired and terminates nothing lane-wide, so there is no recovery door to wait for. ${charging}`;
  }
  return `${opening} ${ledger}. Local data is not reaching the cloud. Whether this lane STOPPED ATTEMPTING or only abandoned the rows past their own ceiling is UNCLASSIFIED for it - ${describeUnclassified(input.source)}, so treat the scope as unknown. ${charging}`;
}

function describeUnclassified(source: LaneGiveUpSource | null): string {
  if (source === null) {
    return "the give-up names no producer, because the durable row it was resumed from could not supply one";
  }
  return `no shape has been classified for this lane's ${source} producer`;
}

function describeReArm(input: SyncLaneReArmedTelemetryInput): string {
  const gaveUpForMs = wholeCount(input.gaveUpForMs);
  const held =
    gaveUpForMs === null
      ? ""
      : ` after ${describeElapsed(gaveUpForMs)} given up`;
  if (input.trigger === null) {
    return `Sync lane ${input.lane} is collecting again${held}: its give-up cleared because the lane ANSWERED - the server was reachable enough to judge its bytes, so the world is demonstrably no longer the problem.`;
  }
  if (input.trigger === LaneReArmTrigger.Event) {
    return `Sync lane ${input.lane} RE-ARMED${held} because a precondition it was blocked on CHANGED (sign-in, org policy, or compute target). It gets exactly one attempt; a failure re-stamps the give-up immediately, and that failure would be a new problem rather than the old one.`;
  }
  return `Sync lane ${input.lane} RE-ARMED${held} because its widening retry window ELAPSED - nothing says the world is fixed, only that it is worth one more attempt. A failure re-stamps the give-up immediately and widens the window again.`;
}

const LaneGiveUpShape = {
  Terminal: "terminal",
  Ceiling: "ceiling",
  Unclassified: "unclassified",
} as const;

type LaneGiveUpShape = (typeof LaneGiveUpShape)[keyof typeof LaneGiveUpShape];

const LANE_GIVE_UP_SHAPE: Record<
  SyncLane,
  Record<LaneGiveUpSource, LaneGiveUpShape>
> = {
  [SyncLane.ComponentInventory]: {
    [LaneGiveUpSource.EnvironmentalGate]: LaneGiveUpShape.Terminal,
    [LaneGiveUpSource.RowCeiling]: LaneGiveUpShape.Unclassified,
  },
  [SyncLane.SessionMetadata]: {
    [LaneGiveUpSource.EnvironmentalGate]: LaneGiveUpShape.Terminal,
    [LaneGiveUpSource.RowCeiling]: LaneGiveUpShape.Ceiling,
  },
  [SyncLane.InvocationParts]: {
    [LaneGiveUpSource.EnvironmentalGate]: LaneGiveUpShape.Unclassified,
    [LaneGiveUpSource.RowCeiling]: LaneGiveUpShape.Unclassified,
  },
  [SyncLane.TranscriptArchive]: {
    [LaneGiveUpSource.EnvironmentalGate]: LaneGiveUpShape.Unclassified,
    [LaneGiveUpSource.RowCeiling]: LaneGiveUpShape.Unclassified,
  },
  [SyncLane.TraceComments]: {
    [LaneGiveUpSource.EnvironmentalGate]: LaneGiveUpShape.Unclassified,
    [LaneGiveUpSource.RowCeiling]: LaneGiveUpShape.Unclassified,
  },
};

function laneGiveUpShape(
  lane: SyncLane,
  source: LaneGiveUpSource | null
): LaneGiveUpShape {
  return source === null
    ? LaneGiveUpShape.Unclassified
    : LANE_GIVE_UP_SHAPE[lane][source];
}

const LaneItemQueue = {
  Keeps: "keeps",
  None: "none",
  Unclassified: "unclassified",
} as const;

type LaneItemQueue = (typeof LaneItemQueue)[keyof typeof LaneItemQueue];

const LANE_ITEM_QUEUE: Record<SyncLane, LaneItemQueue> = {
  [SyncLane.ComponentInventory]: LaneItemQueue.None,
  [SyncLane.SessionMetadata]: LaneItemQueue.Keeps,
  [SyncLane.InvocationParts]: LaneItemQueue.Unclassified,
  [SyncLane.TranscriptArchive]: LaneItemQueue.Unclassified,
  [SyncLane.TraceComments]: LaneItemQueue.Unclassified,
};

function describeCause(reason: SyncReason | null): string {
  if (reason === null) {
    return "cause UNKNOWN - a give-up resumed from a durable row that could not supply one";
  }
  return reason;
}
