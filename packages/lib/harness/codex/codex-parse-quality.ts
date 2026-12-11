import type { NormalizedParseQuality } from "../parse-quality";

export type CodexParseQualityAccumulator = {
  malformedRateLimits: number;
  orphanedToolOutputs: number;
  ambiguousToolOutputs: number;
};

export type CodexParseQualityScan = {
  totalLines: number;
  malformedLines: number;
  lastLineMalformed: boolean;
  unknownRecords: number;
};

export function buildCodexParseQuality(
  acc: CodexParseQualityAccumulator,
  scan: CodexParseQualityScan
): NormalizedParseQuality {
  return {
    totalLines: scan.totalLines,
    malformedLines: scan.malformedLines,
    truncatedFinalLine: scan.lastLineMalformed,
    ...(acc.malformedRateLimits > 0
      ? { malformedRateLimits: acc.malformedRateLimits }
      : {}),
    ...(scan.unknownRecords > 0 ? { unknownRecords: scan.unknownRecords } : {}),
    ...(acc.orphanedToolOutputs > 0
      ? { orphanedToolOutputs: acc.orphanedToolOutputs }
      : {}),
    ...(acc.ambiguousToolOutputs > 0
      ? { ambiguousToolOutputs: acc.ambiguousToolOutputs }
      : {}),
  };
}
