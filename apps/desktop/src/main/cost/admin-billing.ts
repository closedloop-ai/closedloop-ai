/**
 * @file admin-billing.ts
 * @description Desktop-main (ESM) shared foundation for the vendor billing
 * "admin" clients used by nightly cost reconciliation (FEA-1435/1436). It holds
 * the normalized billed-entry shape, an injectable fetch surface, the
 * network-allowlist guard, a small JSON request helper, and the cursor page
 * walk every client paginates through. The vendor-specific
 * URL building and response parsing live in anthropic-admin-client.ts /
 * openai-admin-client.ts.
 *
 * ── Security posture ─────────────────────────────────────────────────────────
 * These clients carry an org-level Admin key. Two rules are enforced here:
 *   1. The Admin key is sent ONLY in request headers, NEVER in the URL/query
 *      (query strings leak into logs and referrers). Callers pass headers.
 *   2. Every outbound request host is checked against a fixed allowlist
 *      (api.anthropic.com / api.openai.com) via assertAllowedAdminHost, so a
 *      misconfigured base URL can never ship the Admin key to another host.
 * Errors thrown here include the HTTP status and a truncated copy of the
 * vendor's error body, scrubbed of any key-shaped token via redactKeyLikeTokens.
 * We only ever put the key in request headers, but the vendor's *response* is
 * outside our control — OpenAI's 401 body, for instance, echoes a masked copy of
 * the key it received — so we redact before the body can reach an error message,
 * an IPC reply, or the log file. The key itself is never placed in an error.
 */

import { requireHttps } from "../util/require-https.js";
import {
  centsToMicroCents,
  parseDecimalCentsToMicroCents,
  usdToMicroCents,
} from "./cost-math.js";

export type VendorBilledEntry = {
  day: string;

  model: string | null;

  amountMicroCents: number;

  label: string | null;
};

export type ParsedBillingPage = AdminPage<VendorBilledEntry>;

export type AdminFetchResponse = {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
};

export type AdminFetchLike = (
  url: string,
  init: { method: "GET"; headers: Record<string, string>; signal?: AbortSignal }
) => Promise<AdminFetchResponse>;

export const DEFAULT_ADMIN_FETCH: AdminFetchLike = async (url, init) => {
  return fetch(url, init);
};

export const ANTHROPIC_API_HOST = "api.anthropic.com";
export const OPENAI_API_HOST = "api.openai.com";

export function assertAllowedAdminHost(url: string, allowedHost: string): void {
  const parsed = requireHttps(url, "Admin API URL");
  if (parsed.host !== allowedHost) {
    throw new Error(
      `Admin API host not allowed: ${parsed.host} (expected ${allowedHost})`
    );
  }
}

export function redactKeyLikeTokens(text: string): string {
  return text.replace(/sk-[A-Za-z0-9*_-]{4,}/g, "sk-[redacted]");
}

export async function requestAdminJson(
  url: string,
  headers: Record<string, string>,
  fetchImpl: AdminFetchLike,
  vendorLabel: string,
  signal?: AbortSignal
): Promise<unknown> {
  let response: AdminFetchResponse;
  try {
    response = await fetchImpl(url, { method: "GET", headers, signal });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(
      `${vendorLabel} admin API request failed: ${redactKeyLikeTokens(message)}`
    );
  }
  if (!response.ok) {
    let bodyHint = "";
    try {
      const body = await response.text();

      bodyHint = body ? `: ${redactKeyLikeTokens(body).slice(0, 200)}` : "";
    } catch {
      bodyHint = "";
    }
    throw new Error(
      `${vendorLabel} admin API HTTP ${response.status}${bodyHint}`
    );
  }
  // The walk's abort signal also covers the body read.
  try {
    return await response.json();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(
      `${vendorLabel} admin API request failed: ${redactKeyLikeTokens(message)}`
    );
  }
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : null;
}

export function utcDayFromRfc3339(value: unknown, vendorLabel: string): string {
  if (typeof value !== "string") {
    throw new Error(`${vendorLabel} billing: time bucket start is missing`);
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`${vendorLabel} billing: invalid time bucket start`);
  }
  return date.toISOString().slice(0, 10);
}

export function utcDayFromUnixSeconds(
  value: unknown,
  vendorLabel: string
): string {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${vendorLabel} billing: time bucket start is missing`);
  }
  return new Date(value * 1000).toISOString().slice(0, 10);
}

/**
 * How long one fetch may keep paging before it fails. PRD-850 rules out page-count
 * ceilings and leaves time bounds out of its scope; Cosimo Corrigan chose 10 minutes
 * on 2026-12-04 (ISS-14594).
 */
export const ADMIN_PAGE_WALK_DEADLINE_MS = 10 * 60 * 1000;

/** One page of a cursor-paginated admin report, parsed by its vendor client. */
export type AdminPage<T> = {
  items: T[];
  hasMore: boolean;
  nextPage: string | null;
};

/** How a walk names itself in its errors. */
export type AdminPageWalkLabels = {
  subject: string;
  partialResult: string;
};

/** The epoch-ms moment a fetch starting now must finish by. */
export function adminPageWalkDeadline(): number {
  return Date.now() + ADMIN_PAGE_WALK_DEADLINE_MS;
}

/**
 * Follow a vendor's page cursor until it reports no more pages. Every way the
 * walk can stop early throws instead of returning the pages fetched so far,
 * because callers would read a partial result as the whole of the spend. A
 * caller making several walks for one request passes one shared `deadline`.
 */
export async function walkAdminPages<T>(
  labels: AdminPageWalkLabels,
  fetchPage: (
    cursor: string | undefined,
    signal: AbortSignal
  ) => Promise<AdminPage<T>>,
  deadline: number = adminPageWalkDeadline()
): Promise<T[]> {
  const items: T[] = [];
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  for (;;) {
    // The abort signal only ends a request in flight; this check keeps a walk
    // from sending one once the deadline has passed.
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      throw new Error(
        `${labels.subject} was still paging ${ADMIN_PAGE_WALK_DEADLINE_MS / 60_000} minutes after the request started; aborting to avoid ${labels.partialResult}`
      );
    }
    const page = await fetchPage(cursor, AbortSignal.timeout(remainingMs));
    items.push(...page.items);
    if (!page.hasMore) {
      return items;
    }
    cursor = nextWalkCursor(page.nextPage, seenCursors, labels);
  }
}

function nextWalkCursor(
  nextPage: string | null,
  seenCursors: Set<string>,
  { subject, partialResult }: AdminPageWalkLabels
): string {
  if (!nextPage) {
    throw new Error(
      `${subject} claimed more pages (has_more) but returned no page cursor; aborting to avoid ${partialResult}`
    );
  }
  if (seenCursors.has(nextPage)) {
    throw new Error(
      `${subject} returned a page cursor it already sent; aborting to avoid an endless page loop`
    );
  }
  seenCursors.add(nextPage);
  return nextPage;
}

export { centsToMicroCents, parseDecimalCentsToMicroCents, usdToMicroCents };
