export const UNDECLARED_COHORT_COVERAGE_CAVEAT =
  "Counted server-side. This response does not say whether that count covered the whole session cohort or a capped sample of it, so the real number may be higher.";

export function cappedCohortScanCaveat(subject: string): string {
  return `This ${subject} ran in more sessions than this count covers; we counted the ones a single bounded read returned. The real number may be higher.`;
}
