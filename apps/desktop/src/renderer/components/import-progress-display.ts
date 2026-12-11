import { clampNonNegativeCount } from "@repo/api/src/utils/math";
import type { CloudSyncLaneRemainder } from "../../shared/cloud-read-readiness-contract";
import type { QuarantinedStageCounts } from "../../shared/ingest-quarantine-contract";
import { isSyncLaneId, SyncLaneId } from "../../shared/sync-burndown-contract";
import type { IngestProgress } from "../hooks/use-ingest-progress";

export type ImportProgressDisplay = {
  processed: number;
  total: number;
  pct: number;
};

export function describeImportProgress(
  processed: number,
  total: number
): ImportProgressDisplay {
  const displayTotal = clampNonNegativeCount(total);
  const displayProcessed =
    displayTotal > 0
      ? Math.min(clampNonNegativeCount(processed), displayTotal)
      : 0;
  const pct = displayTotal > 0 ? (displayProcessed / displayTotal) * 100 : 0;

  return {
    processed: displayProcessed,
    total: displayTotal,
    pct,
  };
}

export function resolveCouldNotImportCount(
  ingest: IngestProgress | null
): number {
  return clampCount(ingest?.quarantinedCount);
}

export function resolveQuarantinedStageCounts(
  ingest: IngestProgress | null
): QuarantinedStageCounts {
  const total = resolveCouldNotImportCount(ingest);
  const split = ingest?.quarantinedByStage;
  if (!split) {
    return { parse: total, import: 0 };
  }
  return {
    parse: clampCount(split.parse),
    import: clampCount(split.import),
  };
}

function clampCount(value: number | undefined): number {
  return value === undefined ? 0 : clampNonNegativeCount(value);
}

export function describeQuarantinedSources(
  counts: QuarantinedStageCounts,
  noun: string
): string | null {
  const total = counts.parse + counts.import;
  if (total <= 0) {
    return null;
  }
  if (counts.import <= 0) {
    return `${formatCount(total, noun)} couldn't be read`;
  }
  if (counts.parse <= 0) {
    return `${formatCount(total, noun)} couldn't be saved`;
  }
  return `${formatCount(total, noun)} couldn't be imported`;
}

export function describeQuarantinedSessionImpact(
  counts: QuarantinedStageCounts
): string {
  return counts.import > 0
    ? "Some sessions may be partly imported."
    : "Existing sessions are unchanged.";
}

export function formatCount(count: number, singular: string): string {
  return `${count.toLocaleString()} ${count === 1 ? singular : `${singular}s`}`;
}

export function describeUndeliverableItems(count: number): string {
  return `${formatCount(count, "item")} could not be uploaded and will not appear in your workspace.`;
}

export function describeItemsRemaining(
  count: number,
  isLowerBound: boolean
): string {
  const items = formatCount(count, "item");
  return isLowerBound ? `at least ${items}` : items;
}

const SYNC_LANE_NOUN: Record<SyncLaneId, string> = {
  [SyncLaneId.SessionMetadata]: "session",
  [SyncLaneId.InvocationParts]: "session detail",
  [SyncLaneId.TranscriptArchive]: "transcript",
  [SyncLaneId.ComponentInventory]: "activity record",
};

const MAX_NAMED_LANES = 2;

export function describeLaneRemainders(
  remainders: readonly CloudSyncLaneRemainder[]
): string | null {
  if (remainders.length === 0) {
    return null;
  }
  const named = remainders.slice(0, MAX_NAMED_LANES).map(formatLaneRemainder);
  const rest = remainders.length - named.length;
  if (rest > 0) {
    named.push(formatCount(rest, "other kind"));
  }
  return joinLaneClauses(named);
}

function formatLaneRemainder(remainder: CloudSyncLaneRemainder): string {
  const noun = isSyncLaneId(remainder.lane)
    ? SYNC_LANE_NOUN[remainder.lane]
    : "item";
  const items = formatCount(remainder.itemsRemaining, noun);
  return remainder.itemsRemainingIsLowerBound ? `at least ${items}` : items;
}

function joinLaneClauses(clauses: readonly string[]): string {
  if (clauses.length === 1) {
    return clauses[0] ?? "";
  }
  return `${clauses.slice(0, -1).join(", ")} and ${clauses.at(-1)}`;
}

export function describeAllLaneRemainders(
  remainders: readonly CloudSyncLaneRemainder[]
): string | null {
  if (remainders.length === 0) {
    return null;
  }
  return joinLaneClauses(remainders.map(formatLaneRemainder));
}
