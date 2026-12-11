/**
 * @file admin-page-walk.test.ts
 * @description ISS-14594: the vendor cost clients page through
 * walkAdminPages (src/main/cost/admin-billing.ts), which has no page-count
 * ceiling. These cases pin the time bound that replaces it: a fetch still
 * paging at ADMIN_PAGE_WALK_DEADLINE_MS throws, a request still in flight then
 * is aborted, and one analytics request shares a single deadline across days.
 */
import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";
import {
  ADMIN_PAGE_WALK_DEADLINE_MS,
  type AdminFetchLike,
  type AdminFetchResponse,
} from "../src/main/cost/admin-billing.js";
import { AnthropicAdminClient } from "../src/main/cost/anthropic-admin-client.js";
import { ClaudeCodeAnalyticsClient } from "../src/main/cost/claude-code-analytics-client.js";
import { OpenAiAdminClient } from "../src/main/cost/openai-admin-client.js";
import { makeFetch } from "./helpers/admin-fetch.js";

const MINUTE_MS = 60_000;
const DEADLINE_MINUTES = ADMIN_PAGE_WALK_DEADLINE_MS / MINUTE_MS;
const START = Date.parse("2026-05-20T00:00:00Z");
const ABORTED_REQUEST =
  /Anthropic admin API request failed: .*aborted due to timeout/;

afterEach(() => {
  vi.useRealTimers();
});

test("a walk still paging at the deadline throws instead of returning a partial bill", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  let calls = 0;
  // Every page is new, so only the deadline can end this walk.
  const fetch: AdminFetchLike = () => {
    calls += 1;
    if (calls > 2 * DEADLINE_MINUTES) {
      return Promise.reject(new Error("walk ran past its deadline"));
    }
    vi.setSystemTime(Date.now() + MINUTE_MS);
    return jsonResponse(costReportPage(`PAGE_${calls + 1}`));
  };
  const client = new AnthropicAdminClient({
    apiKey: "sk-ant-admin-TEST",
    fetch,
  });
  await assert.rejects(
    () => client.fetchCostReport({ startingAt: "2026-05-20T00:00:00Z" }),
    new RegExp(
      `still paging ${DEADLINE_MINUTES} minutes after the request started; aborting to avoid a partial \\(understated\\) bill`
    )
  );
  assert.equal(calls, DEADLINE_MINUTES);
});

test("a request still in flight at the deadline is aborted", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  let calls = 0;
  const fetch: AdminFetchLike = (_url, { signal }) => {
    calls += 1;
    if (calls === 1) {
      vi.setSystemTime(START + ADMIN_PAGE_WALK_DEADLINE_MS - 20);
      return jsonResponse(costReportPage("PAGE_2"));
    }
    if (!signal) {
      return Promise.reject(new Error("request carried no abort signal"));
    }
    // Never answers: only the walk's signal can end this request.
    return new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
    });
  };
  const client = new AnthropicAdminClient({
    apiKey: "sk-ant-admin-TEST",
    fetch,
  });
  await assert.rejects(
    () => client.fetchCostReport({ startingAt: "2026-05-20T00:00:00Z" }),
    ABORTED_REQUEST
  );
  assert.equal(calls, 2);
});

test("one analytics request shares a single deadline across its days", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  let calls = 0;
  const fetch: AdminFetchLike = (_url, { signal }) => {
    calls += 1;
    if (calls === 1) {
      // The first day alone uses up the whole budget.
      vi.setSystemTime(START + ADMIN_PAGE_WALK_DEADLINE_MS + MINUTE_MS);
      return jsonResponse({ data: [], has_more: false, next_page: null });
    }
    if (!signal) {
      return Promise.reject(new Error("request carried no abort signal"));
    }
    // Like real fetch, a request sent past the deadline only ever aborts.
    return new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
    });
  };
  const client = new ClaudeCodeAnalyticsClient({
    apiKey: "sk-ant-admin-TEST",
    fetch,
  });
  await assert.rejects(
    () => client.fetchUsage({ startDay: "2026-05-19", endDay: "2026-05-20" }),
    new RegExp(
      `Claude Code analytics for 2026-05-20 was still paging ${DEADLINE_MINUTES} minutes after the request started`
    )
  );
  assert.equal(calls, 1);
});

test("every client passes an abort signal to each request", async () => {
  const done = { data: [], has_more: false, next_page: null };

  const anthropic = makeFetch([done]);
  await new AnthropicAdminClient({
    apiKey: "sk-ant-admin-TEST",
    fetch: anthropic.fetch,
  }).fetchCostReport({ startingAt: "2026-05-20T00:00:00Z" });

  const openAi = makeFetch([done]);
  await new OpenAiAdminClient({
    apiKey: "sk-admin-TEST",
    fetch: openAi.fetch,
  }).fetchCosts({ startTime: START / 1000 });

  const analytics = makeFetch([done]);
  await new ClaudeCodeAnalyticsClient({
    apiKey: "sk-ant-admin-TEST",
    fetch: analytics.fetch,
  }).fetchUsage({ startDay: "2026-05-20", endDay: "2026-05-20" });

  for (const { calls } of [anthropic, openAi, analytics]) {
    assert.equal(calls.length, 1);
    const { signal } = calls[0];
    assert.ok(signal instanceof AbortSignal);
    assert.equal(signal.aborted, false);
  }
});

function costReportPage(nextPage: string) {
  return {
    data: [
      {
        starting_at: "2026-05-20T00:00:00Z",
        results: [{ amount: "1", cost_type: "tokens", model: "m1" }],
      },
    ],
    has_more: true,
    next_page: nextPage,
  };
}

function jsonResponse(body: unknown): Promise<AdminFetchResponse> {
  return Promise.resolve({
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
  });
}
