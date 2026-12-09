import type { ActivityBucket } from "@repo/api/src/types/activity-bucket";
import type {
  TranscriptTurnIdentity,
  TurnItem,
} from "@repo/api/src/types/agent-session";

export type TraceRowBucketWindow = Pick<
  ActivityBucket,
  "binStartMs" | "binEndMs"
>;

export type TraceRowTranslators = {
  toRendered: (
    sourceRow: number,
    bucketWindow?: TraceRowBucketWindow
  ) => number | null;
  toTrace: (renderedRow: number) => number;
  hasRenderedRows: boolean;
};

export type TraceRowTranslationOptions = {
  allowNearestTime?: boolean;
};

const STRONG_IDENTITY_FIELDS = [
  "eventId",
  "providerToolUseId",
  "userTurnId",
  "agentId",
] as const;

export function translateTraceRowToRendered(
  sourceRow: number,
  sourceItems: readonly TurnItem[],
  renderedItems: readonly TurnItem[],
  options?: TraceRowTranslationOptions,
  bucketWindow?: TraceRowBucketWindow
): number | null {
  if (sourceItems === renderedItems) {
    return sourceRow;
  }
  const identities = collectTraceRowIdentities(sourceItems, sourceRow);
  const byStrongId =
    identities.length > 0
      ? findRenderedRowByStrongIdentity(renderedItems, identities)
      : null;
  if (byStrongId !== null) {
    return byStrongId;
  }
  if (options?.allowNearestTime === false) {
    return null;
  }
  const byBucketWindow = findRenderedRowInBucketWindow(
    renderedItems,
    bucketWindow
  );
  if (byBucketWindow !== null) {
    return byBucketWindow;
  }
  const byTime = findRenderedRowByNearestTime(
    sourceItems,
    sourceRow,
    renderedItems
  );
  if (byTime !== null) {
    return byTime;
  }
  return identities.length > 0
    ? findRenderedRowByGroupTag(renderedItems, identities)
    : null;
}

export function translateRenderedRowToTrace(
  renderedRow: number,
  sourceItems: readonly TurnItem[],
  renderedItems: readonly TurnItem[],
  options?: TraceRowTranslationOptions
): number {
  if (sourceItems === renderedItems) {
    return renderedRow;
  }
  const identities = collectTraceRowIdentities(renderedItems, renderedRow);
  const byStrongId =
    identities.length > 0
      ? findRenderedRowByStrongIdentity(sourceItems, identities)
      : null;
  if (byStrongId !== null) {
    return byStrongId;
  }
  if (options?.allowNearestTime === false) {
    return renderedRow;
  }
  const byTime = findRenderedRowByNearestTime(
    renderedItems,
    renderedRow,
    sourceItems
  );
  if (byTime !== null) {
    return byTime;
  }
  const byGroup =
    identities.length > 0
      ? findRenderedRowByGroupTag(sourceItems, identities)
      : null;
  return byGroup ?? renderedRow;
}

export function collectTraceRowIdentities(
  items: readonly TurnItem[],
  row: number
): TranscriptTurnIdentity[] {
  for (const item of items) {
    if ("_row" in item && item._row === row) {
      return traceItemIdentities(item);
    }
  }
  return [];
}

export function traceItemIdentities(item: TurnItem): TranscriptTurnIdentity[] {
  const identities: TranscriptTurnIdentity[] = [];
  if ("transcriptIdentity" in item && item.transcriptIdentity) {
    identities.push(item.transcriptIdentity);
  }
  if (item.type === "tools") {
    for (const tool of item.items) {
      if (tool.transcriptIdentity) {
        identities.push(tool.transcriptIdentity);
      }
    }
  }
  return identities;
}

function findRenderedRowByStrongIdentity(
  items: readonly TurnItem[],
  identities: readonly TranscriptTurnIdentity[]
): number | null {
  return findRowMatching(items, identities, strongIdentityMatch);
}

function findRenderedRowByGroupTag(
  items: readonly TurnItem[],
  identities: readonly TranscriptTurnIdentity[]
): number | null {
  return findRowMatching(items, identities, externalAgentGroupMatch);
}

function findRowMatching(
  items: readonly TurnItem[],
  identities: readonly TranscriptTurnIdentity[],
  predicate: (
    candidate: TranscriptTurnIdentity,
    target: TranscriptTurnIdentity
  ) => boolean
): number | null {
  for (const item of items) {
    if (!("_row" in item)) {
      continue;
    }
    const candidates = traceItemIdentities(item);
    const matches = candidates.some((candidate) =>
      identities.some((identity) => predicate(candidate, identity))
    );
    if (matches) {
      return item._row;
    }
  }
  return null;
}

function strongIdentityMatch(
  left: TranscriptTurnIdentity,
  right: TranscriptTurnIdentity
): boolean {
  return STRONG_IDENTITY_FIELDS.some((field) =>
    idsEqual(left[field], right[field])
  );
}

function timestampOrdinalMatch(
  left: TranscriptTurnIdentity,
  right: TranscriptTurnIdentity
): boolean {
  return (
    left.timestamp !== undefined &&
    left.timestamp === right.timestamp &&
    left.timestampOrdinal !== undefined &&
    left.timestampOrdinal === right.timestampOrdinal
  );
}

function externalAgentGroupMatch(
  left: TranscriptTurnIdentity,
  right: TranscriptTurnIdentity
): boolean {
  return idsEqual(left.externalAgentId, right.externalAgentId);
}

export function transcriptIdentitiesMatch(
  left: TranscriptTurnIdentity | null | undefined,
  right: TranscriptTurnIdentity | null | undefined
): boolean {
  if (!(left && right)) {
    return false;
  }
  return (
    strongIdentityMatch(left, right) ||
    timestampOrdinalMatch(left, right) ||
    externalAgentGroupMatch(left, right)
  );
}

function idsEqual(
  left: string | undefined,
  right: string | undefined
): boolean {
  return left !== undefined && left === right;
}

export const IDENTITY_TRACE_ROW_TRANSLATORS: TraceRowTranslators = {
  toRendered: (sourceRow) => sourceRow,
  toTrace: (renderedRow) => renderedRow,
  hasRenderedRows: true,
};

export function buildTraceRowTranslators(
  sourceItems: readonly TurnItem[],
  renderedItems: readonly TurnItem[],
  options?: TraceRowTranslationOptions
): TraceRowTranslators {
  return {
    toRendered: (sourceRow, bucketWindow) =>
      translateTraceRowToRendered(
        sourceRow,
        sourceItems,
        renderedItems,
        options,
        bucketWindow
      ),
    toTrace: (renderedRow) =>
      translateRenderedRowToTrace(
        renderedRow,
        sourceItems,
        renderedItems,
        options
      ),
    hasRenderedRows: renderedItems.length > 0,
  };
}

function findItemByRow(
  items: readonly TurnItem[],
  row: number
): TurnItem | null {
  for (const item of items) {
    if ("_row" in item && item._row === row) {
      return item;
    }
  }
  return null;
}

function turnItemMs(item: TurnItem): number | null {
  if ("tMs" in item && Number.isFinite(item.tMs)) {
    return isEpochSentinel(item.tMs) ? null : item.tMs;
  }
  if ("t" in item && typeof item.t === "string") {
    const parsed = Date.parse(item.t);
    if (!Number.isFinite(parsed) || isEpochSentinel(parsed)) {
      return null;
    }
    return parsed;
  }
  return null;
}

function isEpochSentinel(ms: number): boolean {
  return ms === 0;
}

export const NEAREST_TIME_MAX_DISTANCE_MS = 10 * 60 * 1000;

function findRenderedRowByNearestTime(
  sourceItems: readonly TurnItem[],
  sourceRow: number,
  targetItems: readonly TurnItem[]
): number | null {
  const source = findItemByRow(sourceItems, sourceRow);
  const sourceMs = source ? turnItemMs(source) : null;
  if (sourceMs === null) {
    return null;
  }
  let nearestRow: number | null = null;
  let nearestDistance = Number.POSITIVE_INFINITY;
  let nearestIsTie = false;
  for (const item of targetItems) {
    if (!("_row" in item)) {
      continue;
    }
    const ms = turnItemMs(item);
    if (ms === null) {
      continue;
    }
    const distance = Math.abs(ms - sourceMs);
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearestRow = item._row;
      nearestIsTie = false;
    } else if (distance === nearestDistance) {
      nearestIsTie = true;
    }
  }
  if (nearestRow === null || nearestDistance > NEAREST_TIME_MAX_DISTANCE_MS) {
    return null;
  }
  return nearestIsTie ? null : nearestRow;
}

function findRenderedRowInBucketWindow(
  renderedItems: readonly TurnItem[],
  bucketWindow: TraceRowBucketWindow | undefined
): number | null {
  const { binStartMs, binEndMs } = bucketWindow ?? {};
  if (binStartMs === undefined || binEndMs === undefined) {
    return null;
  }
  let earliestRow: number | null = null;
  let earliestMs = Number.POSITIVE_INFINITY;
  for (const item of renderedItems) {
    if (!("_row" in item)) {
      continue;
    }
    const ms = turnItemMs(item);
    if (ms !== null && ms >= binStartMs && ms < binEndMs && ms < earliestMs) {
      earliestMs = ms;
      earliestRow = item._row;
    }
  }
  return earliestRow;
}
