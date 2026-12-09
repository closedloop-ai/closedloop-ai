export type MergedPrVerificationCensus = {
  hasSessionLinkedMergedPrs: boolean;
  hasVerifiedMergedPrs: boolean;
};

export function isMergedPrPopulationUnmeasured(
  census: MergedPrVerificationCensus
): boolean {
  return census.hasSessionLinkedMergedPrs && !census.hasVerifiedMergedPrs;
}
