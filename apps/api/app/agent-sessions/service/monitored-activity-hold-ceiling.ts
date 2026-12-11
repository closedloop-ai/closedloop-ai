import { monitoredActivityTargetKey } from "@repo/api/src/types/monitored-activity-target";
import { log } from "@repo/observability/log";
import {
  EmissionRollupCause,
  FixedWindowEmissionThrottle,
} from "@/lib/observability/fixed-window-emission-throttle";
import {
  type MonitoredActivityCandidate,
  monitoredActivityCandidateIdentity,
} from "./monitored-session-activity-shared";
import type { AgentSessionUpsertTx } from "./records";

export const MONITORED_ACTIVITY_HOLD_CEILING_MS = 30 * 60 * 1000;

const HOLD_EXPIRED_LOG_MESSAGE =
  "Monitored session activity hold reached its ceiling";

export function collectExpiredMonitoredActivityHolds(
  heldCandidates: readonly MonitoredActivityCandidate[],
  receivedAt: Date,
  monitoredActivityHeldSince: Date | null
): MonitoredActivityHoldExpiry {
  const ownAge = new Set<string>();
  let tripped = false;
  const ceilingMs = resolveHoldCeilingCutoffMs(
    receivedAt,
    monitoredActivityHeldSince
  );
  for (const candidate of heldCandidates) {
    const verdict = monitoredActivityHoldVerdictAt(
      candidate,
      ceilingMs,
      receivedAt.getTime()
    );
    if (verdict === HoldVerdict.OwnAge) {
      ownAge.add(monitoredActivityCandidateIdentity(candidate));
    }
    tripped ||= verdict !== HoldVerdict.Held;
  }
  if (!tripped) {
    return { expired: ownAge, ownAge };
  }
  return {
    expired: new Set(heldCandidates.map(monitoredActivityCandidateIdentity)),
    ownAge,
  };
}

export type MonitoredActivityHoldExpiry = {
  expired: ReadonlySet<string>;
  ownAge: ReadonlySet<string>;
};

function monitoredActivityHoldVerdictAt(
  candidate: MonitoredActivityCandidate,
  ceilingMs: number | null,
  deliveredAtMs: number
): HoldVerdict {
  if (ceilingMs === null) {
    return HoldVerdict.Held;
  }
  const occurredAtMs = Date.parse(candidate.event.occurredAt);
  if (!Number.isFinite(occurredAtMs)) {
    return HoldVerdict.OwnAge;
  }
  if (occurredAtMs > deliveredAtMs) {
    return HoldVerdict.HoldAge;
  }
  return occurredAtMs < ceilingMs ? HoldVerdict.OwnAge : HoldVerdict.Held;
}

function resolveHoldCeilingCutoffMs(
  receivedAt: Date,
  monitoredActivityHeldSince: Date | null
): number | null {
  if (monitoredActivityHeldSince === null) {
    return null;
  }
  const heldSinceMs = monitoredActivityHeldSince.getTime();
  if (!Number.isFinite(heldSinceMs)) {
    return null;
  }
  const cutoffMs = receivedAt.getTime() - MONITORED_ACTIVITY_HOLD_CEILING_MS;
  return heldSinceMs < cutoffMs ? cutoffMs : null;
}

export async function recordMonitoredActivityHoldStart(
  tx: AgentSessionUpsertTx,
  input: Readonly<{
    sessionArtifactId: string;
    storedHeldSince: Date | null;
    storedPartRetained: boolean | null;
    holdRetained: boolean;
    chunk: Readonly<{ index: number; total: number }> | null | undefined;
    receivedAt: Date;
  }>
): Promise<void> {
  const next = resolveMonitoredActivityHold(input);
  const data: {
    monitoredActivityHeldSince?: Date | null;
    monitoredActivityHoldPartRetained?: boolean;
  } = {};
  if (next.heldSince !== input.storedHeldSince) {
    data.monitoredActivityHeldSince = next.heldSince;
  }
  if (
    next.partRetained !== null &&
    next.partRetained !== (input.storedPartRetained ?? false)
  ) {
    data.monitoredActivityHoldPartRetained = next.partRetained;
  }
  if (Object.keys(data).length === 0) {
    return;
  }
  await tx.sessionDetail.update({
    where: { artifactId: input.sessionArtifactId },
    data,
    select: { artifactId: true },
  });
}

function resolveMonitoredActivityHold(input: {
  storedHeldSince: Date | null;
  storedPartRetained: boolean | null;
  holdRetained: boolean;
  chunk: Readonly<{ index: number; total: number }> | null | undefined;
  receivedAt: Date;
}): { heldSince: Date | null; partRetained: boolean | null } {
  const openedOrStanding = input.storedHeldSince ?? input.receivedAt;
  const chunk = input.chunk;
  if (!chunk || chunk.total <= 1) {
    return {
      heldSince: input.holdRetained ? openedOrStanding : null,
      partRetained: null,
    };
  }
  const earlierPartRetained =
    chunk.index > 0 && (input.storedPartRetained ?? false);
  const partRetained = earlierPartRetained || input.holdRetained;
  if (input.holdRetained) {
    return { heldSince: openedOrStanding, partRetained };
  }
  const lastPart = chunk.index >= chunk.total - 1;
  return {
    heldSince: lastPart && !partRetained ? null : input.storedHeldSince,
    partRetained,
  };
}

const holdExpiredEmissionThrottle = new FixedWindowEmissionThrottle<{
  organizationId: string;
}>({
  onFlush: (context, occurrences, cause) => {
    emitAbandonedHoldRollup(context.organizationId, occurrences, cause);
  },
});

export function reportAbandonedMonitoredActivityHolds(
  context: Readonly<{ computeTargetId: string; organizationId: string }>,
  holdExpiredCount: number
): void {
  if (holdExpiredCount <= 0) {
    return;
  }
  const decision = holdExpiredEmissionThrottle.record(
    context.organizationId,
    { organizationId: context.organizationId },
    Date.now()
  );
  if (decision.flushedSuppressedCount > 0) {
    emitAbandonedHoldRollup(
      context.organizationId,
      decision.flushedSuppressedCount,
      EmissionRollupCause.Window
    );
  }
  if (!decision.emit) {
    return;
  }
  log.warn(HOLD_EXPIRED_LOG_MESSAGE, {
    computeTargetId: context.computeTargetId,
    organizationId: context.organizationId,
    holdExpiredCount,
    holdCeilingMs: MONITORED_ACTIVITY_HOLD_CEILING_MS,
    occurrences: 1,
  });
}

function emitAbandonedHoldRollup(
  organizationId: string,
  occurrences: number,
  flushedBy: EmissionRollupCause
): void {
  log.warn(HOLD_EXPIRED_LOG_MESSAGE, {
    organizationId,
    occurrences,
    aggregated: true,
    flushedBy,
    holdCeilingMs: MONITORED_ACTIVITY_HOLD_CEILING_MS,
  });
}

export function resetAbandonedMonitoredActivityHoldThrottle(): void {
  holdExpiredEmissionThrottle.clear();
}

export function resolveMonitoredActivityHoldExpiry(
  heldCandidates: readonly MonitoredActivityCandidate[],
  receivedAt: Date,
  monitoredActivityHeldSince: Date | null,
  ceilingSettledTargetKeys: ReadonlySet<string>
): {
  expired: Set<string>;
  ceilingSettled: Set<string>;
  sweptByEscalation: Set<string>;
} {
  const ceilingSettled = new Set<string>();
  const stillHeld: MonitoredActivityCandidate[] = [];
  for (const candidate of heldCandidates) {
    if (
      ceilingSettledTargetKeys.has(monitoredActivityTargetKey(candidate.target))
    ) {
      ceilingSettled.add(monitoredActivityCandidateIdentity(candidate));
    } else {
      stillHeld.push(candidate);
    }
  }
  const ceiling = collectExpiredMonitoredActivityHolds(
    stillHeld,
    receivedAt,
    monitoredActivityHeldSince
  );
  const sweptByEscalation = new Set(
    [...ceiling.expired].filter((identity) => !ceiling.ownAge.has(identity))
  );
  const expired = new Set([...ceiling.expired, ...ceilingSettled]);
  return { expired, ceilingSettled, sweptByEscalation };
}

const HoldVerdict = {
  Held: "held",
  OwnAge: "own_age",
  HoldAge: "hold_age",
} as const;
type HoldVerdict = (typeof HoldVerdict)[keyof typeof HoldVerdict];
