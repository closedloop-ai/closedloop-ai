import { PLUGIN_CHILD_KINDS } from "@repo/api/src/types/agent-component";
import {
  ArtifactRefRelation,
  PR_INT_MAX,
  REPOSITORY_FULL_NAME_MAX_LENGTH,
} from "@repo/api/src/types/session-artifact-link";
import type { DashboardListWindow } from "../../shared/agent-db-contract.js";
import { asRecord } from "../../shared/type-guards.js";
import {
  parseOptionalStorageTokenCount,
  readStorageTokenCount,
} from "../cost/token-counts.js";
import type { TokenUsageCounts } from "../dashboard/agent-dashboard-db-types.js";

const GITHUB_REPO_FULL_NAME_RE = /^[\w.-]+\/[\w.-]+$/;
const INTEGER_STRING_RE = /^\d+$/;
const SKILL_NAME_SEPARATOR_RE = /[/:]/;
const LINE_SPLIT_RE = /\r?\n/;
const MARKDOWN_HEADING_PREFIX_RE = /^#+\s*/;
const SQL_SAFE_COMPONENT_KIND_RE = /^[a-z][a-z_]*$/;
const ZONE_LESS_DATE_TIME_RE = /^\d{4}-\d{2}-\d{2}T[\d:.]+$/;

export function strOf(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : undefined;
}

export function safeJsonParse(text: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(text);
    return asRecord(value);
  } catch {
    return null;
  }
}

export function numberFromUnknown(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) {
    return value;
  }
  if (typeof value === "string" && INTEGER_STRING_RE.test(value)) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

export function localDay(col: string): string {
  return `strftime('%Y-%m-%d', ${col}, 'localtime')`;
}

export function localHour(col: string): string {
  return `CAST(strftime('%H', ${col}, 'localtime') AS INTEGER)`;
}

export function formatLocalDayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function localCutoffDay(
  windowDays: number,
  now: Date = new Date()
): string {
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - (windowDays - 1));
  return formatLocalDayKey(cutoff);
}

export function createdArtifactLinksSubquery(): string {
  return `(SELECT DISTINCT artifact_id FROM session_artifact_links
             WHERE relation = '${ArtifactRefRelation.Created}')`;
}

export function nullableNumber(
  value: number | bigint | string | null | undefined
): number | null {
  if (value == null) {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function boundedNonNegativeInt(
  value: number | null
): number | undefined {
  return value != null &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= PR_INT_MAX
    ? value
    : undefined;
}

export function numberOrZero(
  value: number | bigint | string | null | undefined
): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function parseGitHubPrUrl(value: string): GitHubPrUrlParse {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return NOT_A_PR_URL;
  }
  if (parsed.hostname !== "github.com") {
    return NOT_A_PR_URL;
  }
  const [owner, repo, type, rawNumber] = parsed.pathname
    .split("/")
    .filter(Boolean);
  if (!(owner && repo && type === "pull")) {
    return NOT_A_PR_URL;
  }
  const number = numberFromUnknown(rawNumber);
  if (!number) {
    return NOT_A_PR_URL;
  }
  const slug = `${owner}/${repo}`;
  if (isRepoFullNamePastWireBound(slug)) {
    return REPO_PAST_WIRE_BOUND;
  }
  const repoFullName = normalizeRepoFullName(slug);
  return repoFullName ? { ok: true, repoFullName, number } : NOT_A_PR_URL;
}

export function normalizeRepoFullName(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.trim();
  return normalized.length <= REPOSITORY_FULL_NAME_MAX_LENGTH &&
    GITHUB_REPO_FULL_NAME_RE.test(normalized)
    ? normalized
    : null;
}

export function packIdFromSkillName(name: string): string | null {
  const normalized = name.trim();
  const separatorIndex = normalized.search(SKILL_NAME_SEPARATOR_RE);
  if (separatorIndex <= 0) {
    return null;
  }
  return normalized.slice(0, separatorIndex);
}

export function titleFromPlan(content: string): string {
  const firstLine =
    content
      .split(LINE_SPLIT_RE)
      .map((line) => line.replace(MARKDOWN_HEADING_PREFIX_RE, "").trim())
      .find((line) => line.length > 0) ?? "Untitled plan";
  return firstLine.length > 80 ? `${firstLine.slice(0, 77)}...` : firstLine;
}

export function compareIsoDesc(a: string | null, b: string | null): number {
  const left = a ? Date.parse(a) : 0;
  const right = b ? Date.parse(b) : 0;
  return (
    (Number.isFinite(right) ? right : 0) - (Number.isFinite(left) ? left : 0)
  );
}

export function validIso(value: string | null | undefined): string | null {
  return value && Number.isFinite(Date.parse(value)) ? value : null;
}

export function toCanonicalIso(value: string): string {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    return value;
  }
  return new Date(parsed).toISOString();
}

export function maxIso(a: string | null, b: string | null): string | null {
  return compareIsoDesc(a, b) <= 0 ? a : b;
}

export function minIso(a: string | null, b: string | null): string | null {
  if (!a) {
    return b;
  }
  if (!b) {
    return a;
  }
  return compareIsoDesc(a, b) >= 0 ? a : b;
}

export function compareLastUsedThenName<
  T extends { name: string; lastUsedAt: string | null },
>(a: T, b: T): number {
  const byDate = compareIsoDesc(a.lastUsedAt, b.lastUsedAt);
  return byDate === 0 ? a.name.localeCompare(b.name) : byDate;
}

export function truncate(
  value: string | null | undefined,
  max: number
): string | null {
  if (typeof value !== "string" || value.length === 0) {
    return null;
  }
  return value.length > max ? value.slice(0, max) : value;
}

export function safe<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch {
    return undefined;
  }
}

export function escapeSqliteLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

export function tokenCountValue(value: unknown, fieldName: string): number {
  return readStorageTokenCount(value, `sqlite.${fieldName}`);
}

export function normalizeTokenUsageCounts(
  counts: TokenUsageCounts,
  context: string
): TokenUsageCounts {
  return {
    input: tokenCountValue(counts.input, `${context}.input_tokens`),
    output: tokenCountValue(counts.output, `${context}.output_tokens`),
    cacheRead: tokenCountValue(
      counts.cacheRead,
      `${context}.cache_read_tokens`
    ),
    cacheWrite: tokenCountValue(
      counts.cacheWrite,
      `${context}.cache_write_tokens`
    ),
    ...(counts.cacheWriteTtl
      ? {
          cacheWriteTtl: {
            fiveM: tokenCountValue(
              counts.cacheWriteTtl.fiveM,
              `${context}.cache_write_5m_tokens`
            ),
            oneH: tokenCountValue(
              counts.cacheWriteTtl.oneH,
              `${context}.cache_write_1h_tokens`
            ),
          },
        }
      : {}),
  };
}

export function optionalTokenCountValue(
  value: unknown,
  fieldName: string
): number | null {
  return parseOptionalStorageTokenCount(value, `sqlite.${fieldName}`);
}

export function toolInvocationPredicate(column: string): string {
  return `(${column} IS NOT NULL AND ${column} <> '')`;
}

export const MS_PER_DAY = 24 * 60 * 60_000;

export function localTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function coerceDashboardListWindow(
  opts: DashboardListWindow | undefined,
  maxLimit: number
): {
  limit: number;
  offset: number;
} {
  const requestedLimit = opts?.limit;
  const limit =
    typeof requestedLimit === "number" && Number.isFinite(requestedLimit)
      ? Math.min(Math.max(Math.trunc(requestedLimit), 1), maxLimit)
      : maxLimit;
  const requestedOffset = opts?.offset;
  const offset =
    typeof requestedOffset === "number" && Number.isFinite(requestedOffset)
      ? Math.min(
          Math.max(Math.trunc(requestedOffset), 0),
          Number.MAX_SAFE_INTEGER
        )
      : 0;
  return { limit, offset };
}

export const PLUGIN_CHILD_KINDS_SQL_LIST: string = PLUGIN_CHILD_KINDS.map(
  (kind) => {
    if (!SQL_SAFE_COMPONENT_KIND_RE.test(kind)) {
      throw new Error(
        `PLUGIN_CHILD_KINDS_SQL_LIST: "${kind}" is not a bare lowercase identifier and cannot be interpolated into SQL`
      );
    }
    return `'${kind}'`;
  }
).join(", ");

export type DayCount = { day: string; n: bigint };

export function readZoneLessAsUtc(value: string): string {
  return ZONE_LESS_DATE_TIME_RE.test(value) ? `${value}Z` : value;
}

export function isRepoFullNamePastWireBound(value: unknown): boolean {
  return (
    typeof value === "string" &&
    value.trim().length > REPOSITORY_FULL_NAME_MAX_LENGTH
  );
}

export const GitHubPrUrlRefusal = {
  NotAPrUrl: "not_a_pr_url",
  RepoPastWireBound: "repo_past_wire_bound",
} as const;
export type GitHubPrUrlRefusal =
  (typeof GitHubPrUrlRefusal)[keyof typeof GitHubPrUrlRefusal];

export type GitHubPrUrlParse =
  | { ok: true; repoFullName: string; number: number }
  | { ok: false; refusal: GitHubPrUrlRefusal };

const NOT_A_PR_URL: GitHubPrUrlParse = {
  ok: false,
  refusal: GitHubPrUrlRefusal.NotAPrUrl,
};
const REPO_PAST_WIRE_BOUND: GitHubPrUrlParse = {
  ok: false,
  refusal: GitHubPrUrlRefusal.RepoPastWireBound,
};
