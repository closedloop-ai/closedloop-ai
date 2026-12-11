import { z } from "zod";

export const vibeCorpusIdleGapSchema = z.object({
  beforeIso: z.iso.datetime(),
  closeMs: z.number().int().nonnegative(),
});
export type VibeCorpusIdleGap = z.infer<typeof vibeCorpusIdleGapSchema>;

export const vibeCorpusTimeMapSchema = z.object({
  shiftMs: z.number().int(),
  importStartedAt: z.iso.datetime(),
  idleGaps: z.array(vibeCorpusIdleGapSchema),
});
export type VibeCorpusTimeMap = z.infer<typeof vibeCorpusTimeMapSchema>;

export function vibeCorpusTimeMapPath(storePath: string): string {
  return `${storePath}.time-map.json`;
}

export type VibeCorpusOffsets = {
  readonly boundaries: readonly {
    readonly beforeIso: string;
    readonly offsetMs: number;
  }[];
  readonly lastMs: number;
};

export function vibeCorpusOffsets(
  shiftMs: number,
  idleGaps: readonly VibeCorpusIdleGap[]
): VibeCorpusOffsets {
  const ordered = [...idleGaps].sort(
    (a, b) => Date.parse(a.beforeIso) - Date.parse(b.beforeIso)
  );
  let remaining = ordered.reduce((sum, gap) => sum + gap.closeMs, 0);
  const boundaries = ordered.map((gap) => {
    const boundary = {
      beforeIso: gap.beforeIso,
      offsetMs: shiftMs + remaining,
    };
    remaining -= gap.closeMs;
    return boundary;
  });
  return { boundaries, lastMs: shiftMs };
}

export function vibeCorpusOffsetAt(
  offsets: VibeCorpusOffsets,
  ms: number
): number {
  const boundary = offsets.boundaries.find(
    (candidate) => ms < Date.parse(candidate.beforeIso)
  );
  return boundary === undefined ? offsets.lastMs : boundary.offsetMs;
}

export function shiftVibeCorpusInstants(
  text: string,
  map: VibeCorpusTimeMap
): string {
  const importStartedMs = Date.parse(map.importStartedAt);
  const offsets = vibeCorpusOffsets(map.shiftMs, map.idleGaps);
  return text.replace(EMBEDDED_INSTANT, (instant) => {
    const ms = Date.parse(instant);
    return Number.isFinite(ms) && ms < importStartedMs
      ? new Date(ms + vibeCorpusOffsetAt(offsets, ms)).toISOString()
      : instant;
  });
}

const EMBEDDED_INSTANT =
  /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})/g;
