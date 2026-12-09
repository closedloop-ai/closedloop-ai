import assert from "node:assert/strict";
import {
  TokenCostBasis,
  TokenCostCompleteness,
  TokenCostCompletenessReason,
  TokenSourceIdentityAvailability,
} from "@repo/api/src/types/token-cost-provenance";
import { test } from "vitest";
import { HistoricalParseWorkerLimits } from "../src/main/collectors/engine/historical-parse-worker-limits-and-clamping.js";
import {
  HistoricalParseWorkerResponseType,
  historicalParseWorkerResponseSchema,
} from "../src/main/collectors/engine/historical-parse-worker-protocol.js";
import { parsedSessions } from "./historical-parse-worker-response-support.js";
import { makeSession } from "./normalized-session-test-utils.js";

test("historical worker strictly round-trips token provenance and cost completeness", () => {
  const base = makeSession({ sessionId: "worker-token-provenance-session" });
  const tokenRecord = {
    timestamp: "2026-06-07T10:00:05.000Z",
    model: "provider-neutral-model",
    input: 0,
    output: 5,
    cacheRead: 0,
    cacheWrite: 0,
    transportId: "transport-token-1",
    sourceIdentity: {
      availability: TokenSourceIdentityAvailability.Available,
      scheme: "synthetic-source-v1",
      sourceRecordIds: ["source-b", "source-a"],
    },
    costSummary: {
      completeness: TokenCostCompleteness.Partial,
      reason: TokenCostCompletenessReason.ClassificationIncomplete,
      subtotalUsd: 2.5,
      lanes: [
        {
          basis: TokenCostBasis.SubscriptionEquivalent,
          subtotalUsd: 1.5,
        },
        { basis: TokenCostBasis.ApiEstimated, subtotalUsd: 1 },
      ],
    },
  };
  const result = historicalParseWorkerResponseSchema.safeParse({
    type: HistoricalParseWorkerResponseType.Parsed,
    requestId: "historical-parse-1",
    sessions: [{ ...base, tokenSeries: [tokenRecord] }],
  });

  assert.equal(result.success, true);
  if (result.success) {
    assert.deepEqual(parsedSessions(result)[0]?.tokenSeries, [tokenRecord]);
  }
});

test("historical worker rejects unmodelled token-record keys", () => {
  const base = makeSession({
    sessionId: "worker-token-provenance-unknown-key",
  });
  const result = historicalParseWorkerResponseSchema.safeParse({
    type: HistoricalParseWorkerResponseType.Parsed,
    requestId: "historical-parse-1",
    sessions: [
      {
        ...base,
        tokenSeries: [
          {
            ...base.tokenSeries[0],
            unexpectedProvenance: "must-not-strip",
          },
        ],
      },
    ],
  });

  assert.equal(result.success, false);
});

test("historical worker round-trips a tokensByModel key named __proto__", () => {
  const base = makeSession({ sessionId: "worker-tokens-by-model-proto" });
  const tokensByModel = JSON.parse(
    '{"__proto__":{"input":1000,"output":500,"cacheRead":0,"cacheWrite":0},"gpt-5":{"input":7,"output":3,"cacheRead":0,"cacheWrite":0}}'
  );

  const result = historicalParseWorkerResponseSchema.safeParse({
    type: HistoricalParseWorkerResponseType.Parsed,
    requestId: "historical-parse-1",
    sessions: [{ ...base, tokensByModel }],
  });

  assert.equal(result.success, true);
  if (result.success) {
    const parsed = parsedSessions(result)[0]?.tokensByModel;
    assert.deepEqual(Object.keys(parsed ?? {}).sort(), ["__proto__", "gpt-5"]);
    // biome-ignore lint/suspicious/noProto: ISS-8565 regression — the hostile key IS the subject under test
    assert.equal(parsed?.__proto__?.input, 1000);
    assert.equal(Object.getPrototypeOf(parsed), Object.prototype);
  }
});

test("historical worker round-trips a subagent tokensByModel key named __proto__", () => {
  const base = makeSession({ sessionId: "worker-subagent-tokens-proto" });
  const tokensByModel = JSON.parse(
    '{"__proto__":{"input":40,"output":20,"cacheRead":0,"cacheWrite":0},"gpt-5":{"input":1,"output":1,"cacheRead":0,"cacheWrite":0}}'
  );

  const result = historicalParseWorkerResponseSchema.safeParse({
    type: HistoricalParseWorkerResponseType.Parsed,
    requestId: "historical-parse-1",
    sessions: [
      {
        ...base,
        subagents: [
          {
            id: "subagent-proto",
            name: "child-lane",
            tokensByModel,
          },
        ],
      },
    ],
  });

  assert.equal(result.success, true);
  if (result.success) {
    const parsed = parsedSessions(result)[0]?.subagents?.[0]?.tokensByModel;
    assert.deepEqual(Object.keys(parsed ?? {}).sort(), ["__proto__", "gpt-5"]);
    // biome-ignore lint/suspicious/noProto: ISS-8565 regression — the hostile key IS the subject under test
    assert.equal(parsed?.__proto__?.input, 40);
    assert.equal(Object.getPrototypeOf(parsed), Object.prototype);
  }
});

test("historical worker round-trips a subagent metadata key named __proto__", () => {
  const base = makeSession({ sessionId: "worker-subagent-metadata-proto" });
  const metadata = JSON.parse('{"__proto__":{"deep":1},"keep":"value"}');

  const result = historicalParseWorkerResponseSchema.safeParse({
    type: HistoricalParseWorkerResponseType.Parsed,
    requestId: "historical-parse-1",
    sessions: [
      {
        ...base,
        subagents: [
          { id: "subagent-meta-proto", name: "child-lane", metadata },
        ],
      },
    ],
  });

  assert.equal(result.success, true);
  if (result.success) {
    const parsed = parsedSessions(result)[0]?.subagents?.[0]?.metadata;
    assert.deepEqual(Object.keys(parsed ?? {}).sort(), ["__proto__", "keep"]);
    // biome-ignore lint/suspicious/noProto: ISS-10177 regression — the hostile key IS the subject under test
    assert.deepEqual(parsed?.__proto__, { deep: 1 });
    assert.equal(Object.getPrototypeOf(parsed), Object.prototype);
  }
});

test("subagent metadata still enforces the ISS-5797 key and entry-count bounds", () => {
  const base = makeSession({ sessionId: "worker-subagent-metadata-bounds" });

  const overlongKey = historicalParseWorkerResponseSchema.safeParse({
    type: HistoricalParseWorkerResponseType.Parsed,
    requestId: "historical-parse-1",
    sessions: [
      {
        ...base,
        subagents: [
          {
            id: "subagent-long-key",
            name: "child-lane",
            metadata: {
              ["k".repeat(HistoricalParseWorkerLimits.maxShortTextLength + 1)]:
                1,
            },
          },
        ],
      },
    ],
  });
  assert.equal(overlongKey.success, false);

  const tooManyEntries = historicalParseWorkerResponseSchema.safeParse({
    type: HistoricalParseWorkerResponseType.Parsed,
    requestId: "historical-parse-1",
    sessions: [
      {
        ...base,
        subagents: [
          {
            id: "subagent-many-entries",
            name: "child-lane",
            metadata: Object.fromEntries(
              Array.from(
                {
                  length: HistoricalParseWorkerLimits.maxUnknownObjectKeys + 1,
                },
                (_, i) => [`k${i}`, i]
              )
            ),
          },
        ],
      },
    ],
  });
  assert.equal(tooManyEntries.success, false);
});
