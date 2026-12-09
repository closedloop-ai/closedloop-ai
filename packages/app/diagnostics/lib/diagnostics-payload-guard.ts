import { isRecord } from "@repo/lib/harness/type-guards";
import type {
  ActivityCoverageData,
  BackfillStats,
  DiagnosticsPayload,
  DiagnosticsRepoRow,
  DiagnosticsWithheldRow,
  DiagnosticsWithheldScan,
  LinkStatsRow,
  LinkTotals,
} from "./diagnostics-payload";

function isRecordArray(value: unknown): value is Record<string, unknown>[] {
  return Array.isArray(value) && value.every(isRecord);
}

function isCoverageAxisShaped(axis: unknown): boolean {
  return (
    isRecord(axis) &&
    isRecordArray(axis.buckets) &&
    axis.buckets.every((bucket) => isRecord(bucket.cell))
  );
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNullableFiniteNumber(value: unknown): value is number | null {
  return value === null || isFiniteNumber(value);
}

function isNullableString(value: unknown): value is string | null {
  return value === null || isString(value);
}

function isWithheldRowShaped(row: Record<string, unknown>): boolean {
  return (
    isString(row.rootRawId) &&
    isString(row.sourcePath) &&
    isFiniteNumber(row.withheldCount) &&
    isString(row.reason) &&
    isNullableFiniteNumber(row.withheldTokens) &&
    isNullableFiniteNumber(row.withheldCacheTokens) &&
    isNullableString(row.earliestChildStartedAt) &&
    isNullableString(row.latestChildEndedAt) &&
    typeof row.windowPartial === "boolean" &&
    isString(row.observedAt)
  );
}

function isWithheldScanShaped(scan: Record<string, unknown>): boolean {
  return isString(scan.sourcePath) && isString(scan.observedAt);
}

function isCoverageShaped(value: unknown): value is ActivityCoverageData {
  return (
    isRecord(value) &&
    isRecord(value.overall) &&
    Array.isArray(value.axes) &&
    value.axes.every(isCoverageAxisShaped)
  );
}

function fields(payload: DiagnosticsPayload): Record<string, unknown> {
  return isRecord(payload) ? payload : {};
}

export function readReposSection(
  payload: DiagnosticsPayload
): DiagnosticsRepoRow[] | null {
  const repos = fields(payload).repos;
  return isRecordArray(repos) ? (repos as DiagnosticsRepoRow[]) : null;
}

export function readBackfillSection(
  payload: DiagnosticsPayload
): BackfillStats | null {
  const backfill = fields(payload).backfill;
  if (!isRecord(backfill)) {
    return null;
  }
  return isRecord(backfill.artifactLinks) &&
    (backfill.prBackfill === undefined || isRecord(backfill.prBackfill))
    ? (backfill as BackfillStats)
    : null;
}

export function readLinksSection(
  payload: DiagnosticsPayload
): { linkStats: LinkStatsRow[]; linkTotals: LinkTotals } | null {
  const { linkStats, linkTotals } = fields(payload);
  return isRecordArray(linkStats) && isRecord(linkTotals)
    ? {
        linkStats: linkStats as LinkStatsRow[],
        linkTotals: linkTotals as LinkTotals,
      }
    : null;
}

export function readWithheldSection(payload: DiagnosticsPayload): {
  withheld: DiagnosticsWithheldRow[] | undefined;
  scans: DiagnosticsWithheldScan[] | undefined;
} | null {
  const { opencodeWithheld, opencodeWithheldScans } = fields(payload);
  if (
    opencodeWithheld !== undefined &&
    !(
      isRecordArray(opencodeWithheld) &&
      opencodeWithheld.every(isWithheldRowShaped)
    )
  ) {
    return null;
  }
  if (
    opencodeWithheldScans !== undefined &&
    !(
      isRecordArray(opencodeWithheldScans) &&
      opencodeWithheldScans.every(isWithheldScanShaped)
    )
  ) {
    return null;
  }
  return {
    scans: opencodeWithheldScans as DiagnosticsWithheldScan[] | undefined,
    withheld: opencodeWithheld as DiagnosticsWithheldRow[] | undefined,
  };
}

export function readCoverageSection(
  payload: DiagnosticsPayload
): { coverage: ActivityCoverageData | undefined } | null {
  const coverage = fields(payload).activityCoverage;
  if (coverage === undefined) {
    return { coverage: undefined };
  }
  if (!isCoverageShaped(coverage)) {
    return null;
  }
  return { coverage };
}
