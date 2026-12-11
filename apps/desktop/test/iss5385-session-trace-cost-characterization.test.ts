import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { buildSessionTraceSyncFields } from "../src/main/database/session-trace.js";
import {
  baseSessionTraceInput,
  traceTimelineRow,
  traceTokenEvent,
} from "./session-trace-test-utils.js";

const START = "2026-06-07T12:00:00.000Z";
const EVENT_AT = "2026-06-07T12:10:00.000Z";
const END = "2026-06-07T12:20:00.000Z";

type TraceTokenEvent = ReturnType<typeof traceTokenEvent>;

function tokenEvent(overrides: Partial<TraceTokenEvent> = {}): TraceTokenEvent {
  return {
    ...traceTokenEvent(EVENT_AT),
    input_tokens: 100_000,
    output_tokens: 50_000,
    cache_read_tokens: 10_000,
    cache_write_tokens: 10_000,
    ...overrides,
  };
}

function foldCost(event: TraceTokenEvent): {
  input: number;
  output: number;
  cache: number;
} {
  const fields = buildSessionTraceSyncFields(
    baseSessionTraceInput({
      startedAt: START,
      endedAt: END,
      updatedAt: END,
      timelineRows: [traceTimelineRow(START), traceTimelineRow(END)],
      tokenEvents: [event],
    })
  );
  const buckets = fields.activityBuckets ?? [];
  if (buckets.length === 0) {
    throw new Error("the fixture produced no activity buckets");
  }
  return {
    input: buckets.reduce((sum, bucket) => sum + bucket.cIn, 0),
    output: buckets.reduce((sum, bucket) => sum + bucket.cOut, 0),
    cache: buckets.reduce((sum, bucket) => sum + bucket.cCache, 0),
  };
}

describe("ISS-5385 site #5: per-component stored-cost fallback", () => {
  test("a row with NO stored costs derives all four components", () => {
    const derived = foldCost(tokenEvent());

    assert.ok(derived.input > 0);
    assert.ok(derived.output > 0);
    assert.ok(derived.cache > 0);
  });

  test("a row with ALL FOUR stored costs uses them and derives nothing", () => {
    const stored = foldCost(
      tokenEvent({
        input_cost_usd_estimated: 1,
        output_cost_usd_estimated: 2,
        cache_read_cost_usd_estimated: 4,
        cache_creation_cost_usd_estimated: 8,
      })
    );

    assert.equal(stored.input, 1);
    assert.equal(stored.output, 2);
    assert.equal(stored.cache, 12);
  });

  test("ONE stored component leaves the other three derived", () => {
    const derived = foldCost(tokenEvent());
    const partial = foldCost(tokenEvent({ input_cost_usd_estimated: 1 }));

    assert.equal(partial.input, 1);
    assert.equal(partial.output, derived.output);
    assert.equal(partial.cache, derived.cache);
  });

  test("a stored component replaces only its own derived component", () => {
    const derived = foldCost(tokenEvent());
    const partial = foldCost(tokenEvent({ input_cost_usd_estimated: 1 }));

    const derivedTotal = derived.input + derived.output + derived.cache;
    const partialTotal = partial.input + partial.output + partial.cache;

    assert.ok(
      Math.abs(partialTotal - (derivedTotal - derived.input + 1)) < 1e-9
    );
  });

  test("the cache sum mixes a stored term with the other derived term, never both for one column", () => {
    const derived = foldCost(tokenEvent());
    const storedCacheRead = foldCost(
      tokenEvent({ cache_read_cost_usd_estimated: 4 })
    );

    assert.ok(storedCacheRead.cache > 4, "creation is still derived");
    assert.ok(
      storedCacheRead.cache < derived.cache + 4,
      "the derived read cost is not added on top of the stored one"
    );
    assert.equal(storedCacheRead.input, derived.input);
    assert.equal(storedCacheRead.output, derived.output);
  });

  test("a stored 0 is a value, and it does not suppress derivation of the others", () => {
    const derived = foldCost(tokenEvent());
    const zeroInput = foldCost(tokenEvent({ input_cost_usd_estimated: 0 }));

    assert.equal(zeroInput.input, 0);
    assert.equal(zeroInput.output, derived.output);
    assert.equal(zeroInput.cache, derived.cache);
  });

  test("an unpriced component is no longer indistinguishable from a free one", () => {
    const partial = foldCost(tokenEvent({ input_cost_usd_estimated: 1 }));
    const genuinelyFree = foldCost(
      tokenEvent({
        input_cost_usd_estimated: 1,
        output_cost_usd_estimated: 0,
        cache_read_cost_usd_estimated: 0,
        cache_creation_cost_usd_estimated: 0,
      })
    );

    assert.notDeepEqual(partial, genuinelyFree);
    assert.ok(partial.output > 0);
    assert.ok(partial.cache > 0);
  });

  test("a pre-FEA-2344 row (cache_creation NULL, cost folded into input) is not double-counted", () => {
    const derived = foldCost(tokenEvent());
    const legacy = foldCost(
      tokenEvent({
        input_cost_usd_estimated: derived.input + derived.cache,
        output_cost_usd_estimated: derived.output,
        cache_read_cost_usd_estimated: 0,
        cache_creation_cost_usd_estimated: null,
      })
    );

    assert.equal(legacy.cache, 0);
    assert.ok(
      Math.abs(
        legacy.input +
          legacy.output +
          legacy.cache -
          (derived.input + derived.output + derived.cache)
      ) < 1e-9
    );
  });
});
