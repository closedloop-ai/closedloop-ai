import type { BranchPhaseAttributionSegment } from "@repo/api/src/types/branch-phase-attribution";

type ScanMethodName = "filter" | "find" | "findIndex" | "some";
type ScanMethod = (
  this: unknown[],
  predicate: (...args: unknown[]) => unknown,
  thisArg?: unknown
) => unknown;

const SCAN_METHOD_NAMES: readonly ScanMethodName[] = [
  "filter",
  "find",
  "findIndex",
  "some",
];

export type FieldReadTally = { reads: number };

export function countPredicateInvocations(run: () => void): number {
  let invocations = 0;
  const scans = Array.prototype as unknown as Record<
    ScanMethodName,
    ScanMethod
  >;
  const originals = SCAN_METHOD_NAMES.map(
    (name) => [name, scans[name]] as const
  );
  for (const [name, original] of originals) {
    scans[name] = function patched(predicate, thisArg) {
      return original.call(
        this,
        (...args: unknown[]) => {
          invocations += 1;
          return predicate(...args);
        },
        thisArg
      );
    };
  }
  try {
    run();
  } finally {
    for (const [name, original] of originals) {
      scans[name] = original;
    }
  }
  return invocations;
}

export function countingSegment(
  segment: BranchPhaseAttributionSegment,
  tally: FieldReadTally
): BranchPhaseAttributionSegment {
  return {
    ...segment,
    get startMs() {
      tally.reads += 1;
      return segment.startMs;
    },
    get endMs() {
      tally.reads += 1;
      return segment.endMs;
    },
    get phase() {
      tally.reads += 1;
      return segment.phase;
    },
  };
}
