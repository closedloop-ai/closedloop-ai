export type StorySweepParameters = {
  timeoutMs?: number;
  coverageMs?: number;
};

export const VITEST_DEFAULT_TEST_TIMEOUT_MS = 5000;

export const STORY_SWEEP_COVERAGE_ENV = "STORY_SWEEP_COVERAGE";

export const STORY_SWEEP_COVERAGE_FACTOR = 2.17;

export const STORY_SWEEP_MAX_TIMEOUT_MS = 16_000;

export function isStorySweepCoverage(
  env: Record<string, string | undefined>
): boolean {
  return env[STORY_SWEEP_COVERAGE_ENV] === "1";
}

export function storySweepCoverageFactor(
  env: Record<string, string | undefined>
): number {
  return isStorySweepCoverage(env) ? STORY_SWEEP_COVERAGE_FACTOR : 1;
}

export function resolveStorySweepTimeoutMs(
  sweep: StorySweepParameters | undefined,
  coverageFactor: number
): number {
  if (sweep?.coverageMs !== undefined) {
    return Math.min(
      sweep.coverageMs,
      STORY_SWEEP_MAX_TIMEOUT_MS * coverageFactor
    );
  }
  const requestedMs = sweep?.timeoutMs ?? VITEST_DEFAULT_TEST_TIMEOUT_MS;
  return Math.min(requestedMs, STORY_SWEEP_MAX_TIMEOUT_MS) * coverageFactor;
}
