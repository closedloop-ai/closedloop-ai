import { redactSensitiveText } from "@repo/observability/redact";

const MAX_REASON_LENGTH = 200;
const TRUNCATION_MARKER = "…";

const ABSOLUTE_URL_RE = /https?:\/\/\S+/gi;
const REDACTED_URL = "[redacted-url]";

const RELATIVE_TARGET_QUERY_RE = /(\/[^\s?#]*)[?#]\S*/g;

export type FailureReasonSummary = {
  readonly reason: string;
  readonly count: number;
  readonly distinctReasons: number;
  readonly organizationIds: readonly string[];
  readonly organizationsOmitted: number;
};

export type FailedUnit = {
  readonly organizationId: string;
  readonly reason: string;
};

const MAX_NAMED_ORGANIZATIONS = 5;

export function summarizeFailureReasons(
  failures: readonly FailedUnit[]
): FailureReasonSummary | null {
  if (failures.length === 0) {
    return null;
  }

  const tally = new Map<string, number>();
  const organizationsByReason = new Map<string, Set<string>>();
  for (const failure of failures) {
    tally.set(failure.reason, (tally.get(failure.reason) ?? 0) + 1);
    const organizations =
      organizationsByReason.get(failure.reason) ?? new Set<string>();
    organizations.add(failure.organizationId);
    organizationsByReason.set(failure.reason, organizations);
  }

  let dominant = "";
  let dominantCount = 0;
  for (const [reason, count] of tally) {
    if (
      count > dominantCount ||
      (count === dominantCount && reason < dominant)
    ) {
      dominant = reason;
      dominantCount = count;
    }
  }

  const dominantOrganizations = [
    ...(organizationsByReason.get(dominant) ?? new Set<string>()),
  ].sort();

  return {
    reason: sanitizeFailureReason(dominant),
    count: dominantCount,
    distinctReasons: tally.size,
    organizationIds: dominantOrganizations.slice(0, MAX_NAMED_ORGANIZATIONS),
    organizationsOmitted: Math.max(
      0,
      dominantOrganizations.length - MAX_NAMED_ORGANIZATIONS
    ),
  };
}

export function sanitizeFailureReason(reason: string): string {
  const withoutUrls = reason.replace(ABSOLUTE_URL_RE, REDACTED_URL);
  const withoutQuery = withoutUrls.replace(RELATIVE_TARGET_QUERY_RE, "$1");
  const scrubbed = redactSensitiveText(withoutQuery);
  return scrubbed.length > MAX_REASON_LENGTH
    ? `${scrubbed.slice(0, MAX_REASON_LENGTH)}${TRUNCATION_MARKER}`
    : scrubbed;
}

export const FailureSummaryScope = {
  Day: "day",
  Organization: "organization",
} as const;
export type FailureSummaryScope =
  (typeof FailureSummaryScope)[keyof typeof FailureSummaryScope];

const DOMINANT_COUNT_KEY: Record<FailureSummaryScope, string> = {
  [FailureSummaryScope.Day]: "dominantFailureDays",
  [FailureSummaryScope.Organization]: "dominantFailureOrgs",
};

export function formatFailureSummary(
  summary: FailureReasonSummary,
  scope: FailureSummaryScope
): string {
  const parts = [
    `dominantFailure="${summary.reason}"`,
    `${DOMINANT_COUNT_KEY[scope]}=${summary.count}`,
    `distinctFailureReasons=${summary.distinctReasons}`,
    `dominantFailureOrgIds="${summary.organizationIds.join(",")}"`,
  ];
  if (summary.organizationsOmitted > 0) {
    parts.push(`dominantFailureOrgIdsOmitted=${summary.organizationsOmitted}`);
  }
  return parts.join(" ");
}

export function buildDegradedAlertMessage(
  dayFailureSummary: FailureReasonSummary | null,
  formattedCounts: string
): string {
  const base = `Pensero delivery backfill ran degraded: ${formattedCounts}`;
  return dayFailureSummary
    ? `${base} ${formatFailureSummary(dayFailureSummary, FailureSummaryScope.Day)}`
    : base;
}
