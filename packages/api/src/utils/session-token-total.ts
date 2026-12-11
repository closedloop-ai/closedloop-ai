export type SessionTokenCounters = {
  input: number | null | undefined;
  output: number | null | undefined;
  cacheRead: number | null | undefined;
  cacheWrite: number | null | undefined;
};

function isInterpretableCounter(
  value: number | null | undefined
): value is number | undefined {
  return (
    value === undefined ||
    (value !== null && Number.isFinite(value) && value >= 0)
  );
}

export function resolveSessionTokenTotal(
  counters: SessionTokenCounters
): number | null {
  const terms = [
    counters.input,
    counters.output,
    counters.cacheRead,
    counters.cacheWrite,
  ];
  if (!terms.every(isInterpretableCounter)) {
    return null;
  }
  return terms.reduce<number>((sum, term) => sum + (term ?? 0), 0);
}

export function sumSessionTokenCounters(
  counters: SessionTokenCounters
): number {
  return (
    (counters.input ?? 0) +
    (counters.output ?? 0) +
    (counters.cacheRead ?? 0) +
    (counters.cacheWrite ?? 0)
  );
}
