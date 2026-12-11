/**
 * @file anthropic-admin-client.ts
 * @description Desktop-main (ESM) client for the Anthropic Admin Cost Report
 * (FEA-1435/1436): `GET https://api.anthropic.com/v1/organizations/cost_report`.
 * It fetches what Anthropic actually billed, grouped per day×model, so nightly
 * reconciliation can compare it against the local genai-prices estimate.
 *
 * ── What the endpoint returns (verified against the public API docs) ──────────
 * The response is `{ data: [{ starting_at, ending_at, results: [...] }],
 * has_more, next_page }`. Each result's `amount` is a DECIMAL STRING in the
 * lowest currency unit — i.e. cents — e.g. `"123.45"` USD means $1.23 (hence
 * cost-math.parseDecimalCentsToMicroCents, which parses that exact shape with no
 * float drift). We request `group_by[]=description` so each result carries a
 * `model` (token costs) — server-side tool costs (web_search/code_execution)
 * come back with `model: null` and are reported faithfully for the worker to
 * bucket. `bucket_width=1d` matches the reconciliation day grain.
 *
 * Auth is the org Admin key in the `x-api-key` header plus `anthropic-version`;
 * the key never appears in the URL. Pagination follows `next_page` until the
 * vendor reports no more pages.
 */
import {
  type AdminFetchLike,
  ANTHROPIC_API_HOST,
  asRecord,
  assertAllowedAdminHost,
  DEFAULT_ADMIN_FETCH,
  type ParsedBillingPage,
  parseDecimalCentsToMicroCents,
  requestAdminJson,
  utcDayFromRfc3339,
  type VendorBilledEntry,
  walkAdminPages,
} from "./admin-billing.js";

const COST_REPORT_URL = `https://${ANTHROPIC_API_HOST}/v1/organizations/cost_report`;
const ANTHROPIC_VERSION = "2023-06-01";

const BUCKET_LIMIT = 31;

export type AnthropicAdminClientOptions = {
  apiKey: string;

  fetch?: AdminFetchLike;
};

export type AnthropicCostReportQuery = {
  startingAt: string;

  endingAt?: string;
};

export class AnthropicAdminClient {
  private readonly apiKey: string;
  private readonly fetchImpl: AdminFetchLike;

  constructor(options: AnthropicAdminClientOptions) {
    if (options.apiKey.trim().length === 0) {
      throw new Error("Anthropic admin key is required");
    }
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetch ?? DEFAULT_ADMIN_FETCH;
  }

  async fetchCostReport(
    query: AnthropicCostReportQuery
  ): Promise<VendorBilledEntry[]> {
    return await walkAdminPages(
      {
        subject: "Anthropic cost report",
        partialResult: "a partial (understated) bill",
      },
      async (page, signal) => {
        const url = this.buildUrl(query, page);
        assertAllowedAdminHost(url, ANTHROPIC_API_HOST);
        const payload = await requestAdminJson(
          url,
          {
            "x-api-key": this.apiKey,
            "anthropic-version": ANTHROPIC_VERSION,
            "content-type": "application/json",
          },
          this.fetchImpl,
          "Anthropic",
          signal
        );
        return parseCostReportPage(payload);
      }
    );
  }

  private buildUrl(query: AnthropicCostReportQuery, page?: string): string {
    const url = new URL(COST_REPORT_URL);
    url.searchParams.set("starting_at", query.startingAt);
    if (query.endingAt) {
      url.searchParams.set("ending_at", query.endingAt);
    }
    url.searchParams.set("bucket_width", "1d");

    url.searchParams.append("group_by[]", "description");
    url.searchParams.set("limit", String(BUCKET_LIMIT));
    if (page) {
      url.searchParams.set("page", page);
    }
    return url.toString();
  }
}

function parseCostReportPage(payload: unknown): ParsedBillingPage {
  const root = asRecord(payload);
  if (!(root && Array.isArray(root.data))) {
    throw new Error(
      "Anthropic cost report: malformed response (missing data[])"
    );
  }
  const items: VendorBilledEntry[] = [];
  for (const bucketRaw of root.data) {
    const bucket = asRecord(bucketRaw);
    if (!bucket) {
      throw new Error("Anthropic cost report: malformed time bucket");
    }
    const day = utcDayFromRfc3339(bucket.starting_at, "Anthropic");
    if (!Array.isArray(bucket.results)) {
      throw new Error("Anthropic cost report: time bucket missing results[]");
    }
    for (const resultRaw of bucket.results) {
      const result = asRecord(resultRaw);
      if (!result) {
        throw new Error("Anthropic cost report: malformed result row");
      }
      if (typeof result.amount !== "string") {
        throw new Error(
          "Anthropic cost report: result amount must be a decimal string"
        );
      }
      const amountMicroCents = parseDecimalCentsToMicroCents(result.amount);
      const model = typeof result.model === "string" ? result.model : null;
      const label =
        typeof result.cost_type === "string" ? result.cost_type : null;
      items.push({ day, model, amountMicroCents, label });
    }
  }
  return {
    items,
    hasMore: root.has_more === true,
    nextPage: typeof root.next_page === "string" ? root.next_page : null,
  };
}
