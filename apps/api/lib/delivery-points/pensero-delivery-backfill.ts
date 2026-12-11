import type { NumeratorProvider } from "@repo/api/src/types/numerator-provider";
import { NumeratorProvider as NumeratorProviderValues } from "@repo/api/src/types/numerator-provider";
import { DeliveryMatchOutcome } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import {
  type FetchedDeliverySegment,
  fetchDeliverySegment,
  type PenseroRequestCredential,
  SegmentCompleteness,
} from "@repo/pensero/delivery-client";
import {
  type PenseroDeliveryRow,
  PenseroInteractionKind,
} from "@repo/pensero/delivery-contract";
import {
  buildInteractionIndex,
  type InteractionIndex,
  mergeInteractionIndexes,
  PullRequestResolution,
  resolveDeliveryRows,
} from "@repo/pensero/delivery-interaction-join";
import {
  type BackfillSegment,
  DEFAULT_SEGMENT_THROTTLE_MS,
  isPlanTruncated,
  planBackfillSegments,
} from "./backfill-plan";
import { matchDeliveryRows } from "./delivery-point-matcher";
import {
  type DeliveryPointWrite,
  persistDeliveryPoints,
} from "./delivery-point-store";
import { toNormalizedDeliveryPoint } from "./pensero-delivery-adapter";
import { readStoredInteractionIndex } from "./stored-interaction-index";

export type FailedSegment = {
  readonly segment: BackfillSegment;
  readonly error: string;
};

export type DeliveryBackfillReport = {
  readonly organizationId: string;
  readonly providerId: NumeratorProvider;
  readonly segmentsPlanned: number;
  readonly segmentsFetched: number;
  readonly segmentsFailed: readonly FailedSegment[];
  readonly planTruncated: boolean;
  readonly rowsExtracted: number;
  readonly rowsRejected: number;
  readonly peopleRejected: number;
  readonly interactionsSeededFromStore: number;
  readonly peopleUnbridged: number;
  readonly resolutionCounts: Record<PullRequestResolution, number>;
  readonly outcomeCounts: Record<DeliveryMatchOutcome, number>;
  readonly rowsWritten: number;
  readonly artifactAssociationsWritten: number;
  readonly completeness: SegmentCompleteness;
};

export type DeliveryBackfillOptions = {
  readonly organizationId: string;
  readonly teamIdentifiers?: readonly string[];
  readonly credential?: PenseroRequestCredential;
  readonly endDate: Date;
  readonly lookbackDays: number;
  readonly segmentDays: number;
  readonly maxSegments?: number;
  readonly throttleMs?: number;
  readonly signal?: AbortSignal;
  readonly fetchSegment?: (
    segment: BackfillSegment
  ) => Promise<FetchedDeliverySegment>;
  readonly sleep?: (ms: number) => Promise<void>;
};

export async function runPenseroDeliveryBackfill(
  options: DeliveryBackfillOptions
): Promise<DeliveryBackfillReport> {
  const providerId: NumeratorProvider = NumeratorProviderValues.Pensero;
  const planInput = {
    endDate: options.endDate,
    lookbackDays: options.lookbackDays,
    segmentDays: options.segmentDays,
    maxSegments: options.maxSegments,
  };
  const segments = planBackfillSegments(planInput);
  const throttleMs = Math.max(
    0,
    options.throttleMs ?? DEFAULT_SEGMENT_THROTTLE_MS
  );
  const sleep = options.sleep ?? defaultSleep;
  const fetchSegment =
    options.fetchSegment ??
    ((segment: BackfillSegment) =>
      fetchDeliverySegment({
        startDate: segment.startDate,
        endDate: segment.endDate,
        teamIdentifiers: options.teamIdentifiers,
        credential: options.credential,
        signal: options.signal,
      }));

  const rows: PenseroDeliveryRow[] = [];
  const segmentsFailed: FailedSegment[] = [];
  let segmentsFetched = 0;
  let rowsRejected = 0;
  let peopleRejected = 0;
  let completeness: SegmentCompleteness = SegmentCompleteness.Unverified;
  let fetchedIndex: InteractionIndex = new Map();

  for (const [position, segment] of segments.entries()) {
    if (position > 0 && throttleMs > 0) {
      await sleep(throttleMs);
    }
    try {
      const fetched = await fetchSegment(segment);
      segmentsFetched += 1;
      rows.push(...fetched.segment.rows);
      rowsRejected += fetched.segment.rowsRejected.length;
      peopleRejected += fetched.segment.peopleRejected;
      fetchedIndex = buildInteractionIndex(fetched.segment.rows, fetchedIndex);
      if (fetched.completeness === SegmentCompleteness.TruncationSignalled) {
        completeness = SegmentCompleteness.TruncationSignalled;
      }
    } catch (error) {
      segmentsFailed.push({ segment, error: parseError(error) });
      log.error("[pensero/backfill] Segment fetch failed", {
        organizationId: options.organizationId,
        startDate: segment.startDate,
        endDate: segment.endDate,
        error: parseError(error),
      });
    }
  }

  const storedIndex = await readStoredInteractionIndex(
    options.organizationId,
    providerId,
    pullRequestInteractionIds(rows)
  );
  const index = mergeInteractionIndexes(storedIndex, fetchedIndex);
  const resolved = resolveDeliveryRows(rows, index);
  const { targetsByItemId, userIdByEmail } = await matchDeliveryRows(
    options.organizationId,
    resolved
  );

  const writes: DeliveryPointWrite[] = [];
  for (const entry of resolved) {
    const target = targetsByItemId.get(entry.row.itemId);
    if (!target) {
      continue;
    }
    writes.push({
      point: toNormalizedDeliveryPoint(entry),
      target,
      userId: userIdByEmail.get(entry.row.person.email) ?? null,
    });
  }

  const persisted = await persistDeliveryPoints(
    options.organizationId,
    providerId,
    writes
  );

  return {
    organizationId: options.organizationId,
    providerId,
    segmentsPlanned: segments.length,
    segmentsFetched,
    segmentsFailed,
    planTruncated: isPlanTruncated(planInput, segments),
    rowsExtracted: rows.length,
    rowsRejected,
    peopleRejected,
    interactionsSeededFromStore: storedIndex.size,
    peopleUnbridged: countUnbridged(userIdByEmail),
    resolutionCounts: countResolutions(resolved),
    outcomeCounts: countOutcomes(writes),
    rowsWritten: persisted.rowsWritten,
    artifactAssociationsWritten: persisted.artifactAssociationsWritten,
    completeness,
  };
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function countUnbridged(userIdByEmail: ReadonlyMap<string, string | null>) {
  let unbridged = 0;
  for (const userId of userIdByEmail.values()) {
    if (!userId) {
      unbridged += 1;
    }
  }
  return unbridged;
}

function countResolutions(
  resolved: readonly { resolution: PullRequestResolution }[]
): Record<PullRequestResolution, number> {
  const counts = {
    [PullRequestResolution.Direct]: 0,
    [PullRequestResolution.Interaction]: 0,
    [PullRequestResolution.NoInteraction]: 0,
    [PullRequestResolution.NoCounterpart]: 0,
    [PullRequestResolution.Ambiguous]: 0,
  };
  for (const entry of resolved) {
    counts[entry.resolution] += 1;
  }
  return counts;
}

function countOutcomes(
  writes: readonly DeliveryPointWrite[]
): Record<DeliveryMatchOutcome, number> {
  const counts = {
    [DeliveryMatchOutcome.MATCHED]: 0,
    [DeliveryMatchOutcome.NO_COUNTERPART]: 0,
    [DeliveryMatchOutcome.AMBIGUOUS]: 0,
    [DeliveryMatchOutcome.UNMATCHABLE]: 0,
    [DeliveryMatchOutcome.PENDING_REFERENCE]: 0,
  };
  for (const write of writes) {
    counts[write.target.outcome] += 1;
  }
  return counts;
}

function pullRequestInteractionIds(
  rows: readonly PenseroDeliveryRow[]
): string[] {
  const ids = new Set<string>();
  for (const row of rows) {
    if (row.interaction?.kind === PenseroInteractionKind.PullRequest) {
      ids.add(row.interaction.id);
    }
  }
  return [...ids];
}
