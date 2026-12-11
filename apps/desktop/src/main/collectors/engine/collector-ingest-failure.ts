import {
  ImportIngestFailure,
  ImportParseDegradedSite,
} from "@closedloop-ai/telemetry-contract/app";
import type { NormalizedParseQuality } from "@repo/lib/harness/parse-quality";
import type { NormalizedSession } from "@repo/lib/harness/types";
import {
  corruptibleLineCount,
  corruptLineCount,
} from "./parse-quality-scan.js";

export function reportIngestFailure(
  sink: ((reason: ImportIngestFailure) => void) | undefined,
  reason: ImportIngestFailure
): void {
  try {
    sink?.(reason);
  } catch {}
}

export function parseQualityIngestFailures(
  quality: NormalizedParseQuality | undefined
): ImportIngestFailure[] {
  if (!quality) {
    return [];
  }
  const failures: ImportIngestFailure[] = [];
  const corrupt = corruptLineCount(quality);
  if (corrupt > 0) {
    failures.push(
      corrupt >= corruptibleLineCount(quality)
        ? ImportIngestFailure.SessionParseUnreadable
        : ImportIngestFailure.SessionParseDegraded
    );
  }
  if ((quality.unknownRecords ?? 0) > 0) {
    failures.push(ImportIngestFailure.SessionRecordsUnrouted);
  }
  return failures;
}

export function sessionIngestFailures(
  session: NormalizedSession
): ImportIngestFailure[] {
  const failures = parseQualityIngestFailures(session.parseQuality);
  if (session.payloadClamped === true) {
    failures.push(ImportIngestFailure.SessionPayloadClamped);
  }
  return failures;
}

export function reportUnreadableParseIngestFailures(
  sink: ((reason: ImportIngestFailure) => void) | undefined,
  quality: NormalizedParseQuality
): void {
  if (
    parseQualityIngestFailures(quality).includes(
      ImportIngestFailure.SessionParseUnreadable
    )
  ) {
    reportIngestFailure(sink, ImportIngestFailure.SessionParseUnreadable);
  }
}

export function createUnreadableParseReporter(
  sink: ((reason: ImportIngestFailure) => void) | undefined,
  isImportActive: () => boolean
): (quality: NormalizedParseQuality) => void {
  return (quality) => {
    if (isImportActive()) {
      reportUnreadableParseIngestFailures(sink, quality);
    }
  };
}

export function parseDegradedSite(
  quality: NormalizedParseQuality | undefined
): ImportParseDegradedSite | undefined {
  if (!quality) {
    return undefined;
  }
  const corrupt = corruptLineCount(quality);
  if (corrupt <= 0) {
    return undefined;
  }
  const child = quality.foldedChildMalformedLines ?? 0;
  const descendant = quality.foldedDescendantMalformedLines ?? 0;
  const own = corrupt - child - descendant;
  if (own < 0) {
    return undefined;
  }
  const sites = [
    own > 0 ? ImportParseDegradedSite.MainTranscript : null,
    child > 0 ? ImportParseDegradedSite.FoldedChild : null,
    descendant > 0 ? ImportParseDegradedSite.FoldedDescendant : null,
  ].filter((site) => site !== null);
  if (sites.length === 0) {
    return undefined;
  }
  return sites.length === 1 ? sites[0] : ImportParseDegradedSite.Multiple;
}
