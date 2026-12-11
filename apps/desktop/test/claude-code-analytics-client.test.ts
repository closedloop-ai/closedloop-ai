/**
 * @file claude-code-analytics-client.test.ts
 * @description Unit tests for src/main/cost/claude-code-analytics-client.ts (FEA-1436),
 * the read-only client for Anthropic's Claude Code Analytics report.
 *
 * Reviewed invariants:
 *   (1) the Admin key travels ONLY in the x-api-key header, never the URL/query,
 *       and each request carries anthropic-version + the single-day starting_at;
 *   (2) records flatten to one row per actor×model×day, user_actor → email /
 *       api_actor → key name, and estimated_cost.amount (a NUMBER in cents) is
 *       converted to exact integer micro-cents;
 *   (3) the client loops ONE request per UTC day across the window;
 *   (4) within a day it follows next_page and concatenates pages;
 *   (5) a non-2xx throws with the status; malformed money throws rather than
 *       silently dropping spend; a negative token count throws; a day's pages
 *       are followed to has_more:false past the removed 50-page ceiling; a
 *       cursor repeated within one day throws, and days do not share cursors;
 *   (6) an unknown/future actor shape is surfaced (not dropped) under a stable
 *       label, and an inverted/oversized/impossible-date window is rejected.
 *
 * The network is never touched: the shared recording fake fetch returns canned
 * bodies (see test/helpers/admin-fetch.ts).
 */
import assert from "node:assert/strict";
import { test } from "vitest";
import { ClaudeCodeAnalyticsClient } from "../src/main/cost/claude-code-analytics-client.js";
import { makeFetch } from "./helpers/admin-fetch.js";

function oneDayPage() {
  return {
    data: [
      {
        actor: { type: "user_actor", email_address: "dev@example.com" },
        date: "2026-05-20",
        customer_type: "subscription",
        subscription_type: "enterprise",
        model_breakdown: [
          {
            model: "claude-sonnet-4",

            estimated_cost: { amount: 250, currency: "USD" },
            tokens: {
              input: 1000,
              output: 500,
              cache_creation: 200,
              cache_read: 800,
            },
          },
          {
            model: "claude-opus-4",
            estimated_cost: { amount: 75, currency: "USD" },
            tokens: { input: 10, output: 5 },
          },
        ],
      },
      {
        actor: { type: "api_actor", api_key_name: "ci-bot" },
        date: "2026-05-20",
        customer_type: "api",
        subscription_type: null,
        model_breakdown: [
          {
            model: "claude-haiku-4",
            estimated_cost: { amount: 10, currency: "USD" },
            tokens: { input: 100, output: 50 },
          },
        ],
      },
    ],
    has_more: false,
    next_page: null,
  };
}

test("flattens actor×model×day, maps actor identity, converts cents→micro-cents", async () => {
  const { fetch, calls } = makeFetch([oneDayPage()]);
  const client = new ClaudeCodeAnalyticsClient({
    apiKey: "sk-ant-admin-TEST",
    fetch,
  });

  const records = await client.fetchUsage({
    startDay: "2026-05-20",
    endDay: "2026-05-20",
  });

  assert.deepEqual(records, [
    {
      day: "2026-05-20",
      actor: "dev@example.com",
      actorType: "user",
      model: "claude-sonnet-4",
      estimatedCostMicroCents: 2_500_000,
      inputTokens: 1000,
      outputTokens: 500,
      cacheCreationTokens: 200,
      cacheReadTokens: 800,
    },
    {
      day: "2026-05-20",
      actor: "dev@example.com",
      actorType: "user",
      model: "claude-opus-4",
      estimatedCostMicroCents: 750_000,
      inputTokens: 10,
      outputTokens: 5,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
    },
    {
      day: "2026-05-20",
      actor: "ci-bot",
      actorType: "api_key",
      model: "claude-haiku-4",
      estimatedCostMicroCents: 100_000,
      inputTokens: 100,
      outputTokens: 50,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
    },
  ]);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers["x-api-key"], "sk-ant-admin-TEST");
  assert.equal(calls[0].headers["anthropic-version"], "2023-06-01");
  assert.ok(!calls[0].url.includes("sk-ant-admin-TEST"));
  assert.ok(calls[0].url.includes("starting_at=2026-05-20"));
  assert.ok(calls[0].url.includes("limit=1000"));
});

test("loops one request per UTC day across the window", async () => {
  const emptyDay = { data: [], has_more: false, next_page: null };
  const { fetch, calls } = makeFetch([emptyDay]);
  const client = new ClaudeCodeAnalyticsClient({
    apiKey: "sk-ant-admin-TEST",
    fetch,
  });

  const records = await client.fetchUsage({
    startDay: "2026-05-18",
    endDay: "2026-05-20",
  });

  assert.equal(records.length, 0);
  assert.equal(calls.length, 3);
  assert.ok(calls[0].url.includes("starting_at=2026-05-18"));
  assert.ok(calls[1].url.includes("starting_at=2026-05-19"));
  assert.ok(calls[2].url.includes("starting_at=2026-05-20"));
});

test("follows next_page within a single day and concatenates", async () => {
  const page1 = {
    data: [
      {
        actor: { type: "user_actor", email_address: "a@example.com" },
        model_breakdown: [
          {
            model: "m1",
            estimated_cost: { amount: 100, currency: "USD" },
            tokens: {},
          },
        ],
      },
    ],
    has_more: true,
    next_page: "PAGE_2",
  };
  const page2 = {
    data: [
      {
        actor: { type: "user_actor", email_address: "b@example.com" },
        model_breakdown: [
          {
            model: "m1",
            estimated_cost: { amount: 200, currency: "USD" },
            tokens: {},
          },
        ],
      },
    ],
    has_more: false,
    next_page: null,
  };
  const { fetch, calls } = makeFetch([page1, page2]);
  const client = new ClaudeCodeAnalyticsClient({
    apiKey: "sk-ant-admin-TEST",
    fetch,
  });

  const records = await client.fetchUsage({
    startDay: "2026-05-20",
    endDay: "2026-05-20",
  });

  assert.deepEqual(
    records.map((r) => r.actor),
    ["a@example.com", "b@example.com"]
  );
  assert.equal(calls.length, 2);
  assert.ok(calls[1].url.includes("page=PAGE_2"));
  assert.ok(calls[1].url.includes("starting_at=2026-05-20"));
});

test("a non-2xx response throws with the status", async () => {
  const { fetch } = makeFetch([{ error: "nope" }], {
    status: 403,
    bodyText: '{"error":"not a Team/Enterprise org"}',
  });
  const client = new ClaudeCodeAnalyticsClient({
    apiKey: "sk-ant-admin-TEST",
    fetch,
  });
  await assert.rejects(
    () => client.fetchUsage({ startDay: "2026-05-20", endDay: "2026-05-20" }),
    /Anthropic Claude Code analytics admin API HTTP 403/
  );
});

test("malformed estimated cost throws rather than dropping spend", async () => {
  const { fetch } = makeFetch([
    {
      data: [
        {
          actor: { type: "user_actor", email_address: "a@example.com" },
          model_breakdown: [
            {
              model: "m1",
              estimated_cost: { amount: "250", currency: "USD" },
              tokens: {},
            },
          ],
        },
      ],
      has_more: false,
      next_page: null,
    },
  ]);
  const client = new ClaudeCodeAnalyticsClient({
    apiKey: "sk-ant-admin-TEST",
    fetch,
  });
  await assert.rejects(
    () => client.fetchUsage({ startDay: "2026-05-20", endDay: "2026-05-20" }),
    /estimated_cost\.amount must be a number/
  );
});

test("a negative token count throws rather than recording a nonsensical value", async () => {
  const { fetch } = makeFetch([
    {
      data: [
        {
          actor: { type: "user_actor", email_address: "a@example.com" },
          model_breakdown: [
            {
              model: "m1",
              estimated_cost: { amount: 100, currency: "USD" },
              tokens: { input: -5, output: 10 },
            },
          ],
        },
      ],
      has_more: false,
      next_page: null,
    },
  ]);
  const client = new ClaudeCodeAnalyticsClient({
    apiKey: "sk-ant-admin-TEST",
    fetch,
  });
  await assert.rejects(
    () => client.fetchUsage({ startDay: "2026-05-20", endDay: "2026-05-20" }),
    /token count must be non-negative/
  );
});

// ISS-14594: 51 pages of 1,000 is one page past the removed 50-page cap. Three
// models per actor makes the day's records too many to pass as spread arguments.
test("a day with more than 50,000 actors returns every one of them", async () => {
  const pageSize = 1000;
  const pageCount = 51;
  const pages = Array.from({ length: pageCount }, (_, p) => ({
    data: Array.from({ length: pageSize }, (_, a) => ({
      actor: {
        type: "user_actor",
        email_address: `u${p * pageSize + a}@example.com`,
      },
      model_breakdown: [
        {
          model: "m1",
          estimated_cost: { amount: 1, currency: "USD" },
          tokens: {},
        },
        {
          model: "m2",
          estimated_cost: { amount: 1, currency: "USD" },
          tokens: {},
        },
        {
          model: "m3",
          estimated_cost: { amount: 1, currency: "USD" },
          tokens: {},
        },
      ],
    })),
    has_more: p < pageCount - 1,
    next_page: p < pageCount - 1 ? `PAGE_${p + 2}` : null,
  }));
  const { fetch, calls } = makeFetch(pages);
  const client = new ClaudeCodeAnalyticsClient({
    apiKey: "sk-ant-admin-TEST",
    fetch,
  });
  const records = await client.fetchUsage({
    startDay: "2026-05-20",
    endDay: "2026-05-20",
  });
  assert.equal(new Set(records.map((r) => r.actor)).size, pageSize * pageCount);
  assert.equal(records.length, 3 * pageSize * pageCount);
  assert.equal(calls.length, pageCount);
});

test("a cursor seen earlier in the day throws instead of looping", async () => {
  const page = (next: string) => ({
    data: [
      {
        actor: { type: "user_actor", email_address: "a@example.com" },
        model_breakdown: [
          {
            model: "m1",
            estimated_cost: { amount: 1, currency: "USD" },
            tokens: {},
          },
        ],
      },
    ],
    has_more: true,
    next_page: next,
  });
  const { fetch, calls } = makeFetch([page("A"), page("B"), page("A")]);
  const client = new ClaudeCodeAnalyticsClient({
    apiKey: "sk-ant-admin-TEST",
    fetch,
  });
  await assert.rejects(
    () => client.fetchUsage({ startDay: "2026-05-20", endDay: "2026-05-20" }),
    /page cursor it already sent/
  );
  assert.equal(calls.length, 3);
});

test("the same cursor on two different days is not a repeat", async () => {
  const page = (next: string | null) => ({
    data: [],
    has_more: next !== null,
    next_page: next,
  });
  const { fetch, calls } = makeFetch([
    page("A"),
    page(null),
    page("A"),
    page(null),
  ]);
  const client = new ClaudeCodeAnalyticsClient({
    apiKey: "sk-ant-admin-TEST",
    fetch,
  });
  await client.fetchUsage({ startDay: "2026-05-19", endDay: "2026-05-20" });
  assert.equal(calls.length, 4);
  assert.ok(calls[3].url.includes("starting_at=2026-05-20"));
  assert.ok(calls[3].url.includes("page=A"));
});

test("has_more without a page cursor throws rather than returning a partial day", async () => {
  const { fetch, calls } = makeFetch([
    {
      data: [
        {
          actor: { type: "user_actor", email_address: "a@example.com" },
          model_breakdown: [
            {
              model: "m1",
              estimated_cost: { amount: 1, currency: "USD" },
              tokens: {},
            },
          ],
        },
      ],
      has_more: true,
      next_page: null,
    },
  ]);
  const client = new ClaudeCodeAnalyticsClient({
    apiKey: "sk-ant-admin-TEST",
    fetch,
  });
  await assert.rejects(
    () => client.fetchUsage({ startDay: "2026-05-20", endDay: "2026-05-20" }),
    /claimed more pages .* no page cursor/
  );
  assert.equal(calls.length, 1);
});

test("an unknown actor shape is surfaced under a stable label, not dropped", async () => {
  const { fetch } = makeFetch([
    {
      data: [
        {
          actor: { type: "service_actor", service_name: "future" },
          model_breakdown: [
            {
              model: "m1",
              estimated_cost: { amount: 500, currency: "USD" },
              tokens: {},
            },
          ],
        },
      ],
      has_more: false,
      next_page: null,
    },
  ]);
  const client = new ClaudeCodeAnalyticsClient({
    apiKey: "sk-ant-admin-TEST",
    fetch,
  });
  const records = await client.fetchUsage({
    startDay: "2026-05-20",
    endDay: "2026-05-20",
  });
  assert.equal(records.length, 1);
  assert.equal(records[0].actor, "(unknown actor)");
  assert.equal(records[0].actorType, "api_key");
  assert.equal(records[0].estimatedCostMicroCents, 5_000_000);
});

test("rejects an inverted window and a bad day string", async () => {
  const { fetch } = makeFetch([{ data: [], has_more: false, next_page: null }]);
  const client = new ClaudeCodeAnalyticsClient({
    apiKey: "sk-ant-admin-TEST",
    fetch,
  });
  await assert.rejects(
    () => client.fetchUsage({ startDay: "2026-05-20", endDay: "2026-05-18" }),
    /endDay is before startDay/
  );
  await assert.rejects(
    () => client.fetchUsage({ startDay: "2026/05/20", endDay: "2026-05-20" }),
    /startDay must be YYYY-MM-DD/
  );

  await assert.rejects(
    () => client.fetchUsage({ startDay: "2026-02-30", endDay: "2026-02-30" }),
    /startDay is not a real date/
  );
});

test("rejects an empty Admin key at construction", () => {
  assert.throws(
    () => new ClaudeCodeAnalyticsClient({ apiKey: "   " }),
    /Anthropic admin key is required/
  );
});
