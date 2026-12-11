import { toIsoDateOnly } from "@/lib/date-only";

const MS_PER_DAY = 86_400_000;

export type BackfillSegment = {
  readonly startDate: string;
  readonly endDate: string;
};

export type BackfillPlanInput = {
  readonly endDate: Date;
  readonly lookbackDays: number;
  readonly segmentDays: number;
  readonly maxSegments?: number;
};

export const DEFAULT_MAX_BACKFILL_SEGMENTS = 60;

export const DEFAULT_SEGMENT_THROTTLE_MS = 1000;

export function planBackfillSegments(
  input: BackfillPlanInput
): BackfillSegment[] {
  const lookbackDays = requireDayCount("lookbackDays", input.lookbackDays);
  const segmentDays = requireDayCount("segmentDays", input.segmentDays);
  const maxSegments = requireDayCount(
    "maxSegments",
    input.maxSegments ?? DEFAULT_MAX_BACKFILL_SEGMENTS
  );
  requireUsableEndDate(input.endDate);

  const endUtcMs = Date.UTC(
    input.endDate.getUTCFullYear(),
    input.endDate.getUTCMonth(),
    input.endDate.getUTCDate()
  );
  const earliestUtcMs = endUtcMs - (lookbackDays - 1) * MS_PER_DAY;

  const segments: BackfillSegment[] = [];
  let segmentEndMs = endUtcMs;
  while (segmentEndMs >= earliestUtcMs && segments.length < maxSegments) {
    const rawStartMs = segmentEndMs - (segmentDays - 1) * MS_PER_DAY;
    const segmentStartMs = Math.max(rawStartMs, earliestUtcMs);
    segments.push({
      startDate: toIsoDateOnly(new Date(segmentStartMs)),
      endDate: toIsoDateOnly(new Date(segmentEndMs)),
    });
    segmentEndMs = segmentStartMs - MS_PER_DAY;
  }
  return segments;
}

export function isPlanTruncated(
  input: BackfillPlanInput,
  segments: readonly BackfillSegment[]
): boolean {
  const lookbackDays = requireDayCount("lookbackDays", input.lookbackDays);
  const segmentDays = requireDayCount("segmentDays", input.segmentDays);
  const required = Math.ceil(lookbackDays / segmentDays);
  return segments.length < required;
}

function requireDayCount(label: string, value: number): number {
  if (!Number.isFinite(value)) {
    throw new Error(
      `Backfill plan input "${label}" must be a finite number of days; received ${value}.`
    );
  }
  return Math.max(1, Math.floor(value));
}

function requireUsableEndDate(endDate: Date): void {
  if (Number.isNaN(endDate.getTime())) {
    throw new Error(
      'Backfill plan input "endDate" must be a valid Date; received an Invalid Date.'
    );
  }
}
