export type NormalizedParseQuality = {
  totalLines: number;
  malformedLines: number;
  truncatedFinalLine: boolean;
  malformedRateLimits?: number;
  malformedPrLinkNumbers?: number;
  unknownRecords?: number;
  orphanedToolOutputs?: number;
  ambiguousToolOutputs?: number;
  childTruncatedFinalLines?: number;
  foldedChildMalformedLines?: number;
  foldedDescendantMalformedLines?: number;
};
