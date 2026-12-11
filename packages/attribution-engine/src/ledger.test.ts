import { describe, expect, it } from "vitest";
import { buildLedger, LedgerBuilder, TimeSource } from "./ledger.ts";
import { CarryReason, splitWhole, tokenKinds } from "./ledger-math.ts";
import {
  DiagnosticReason,
  Harness,
  type TranscriptRecord,
  UsageSource,
} from "./model.ts";
import { readLines, TranscriptCursor } from "./reader.ts";

describe("request ledger", () => {
  it("charges one Claude snapshot and classifies a same-context cache rewrite as carry", async () => {
    const ledger = await read(Harness.Claude, [
      assistant("first", {
        output_tokens: 1,
        cache_creation_input_tokens: 120,
      }),
      assistant("first", {
        output_tokens: 5,
        cache_creation_input_tokens: 120,
      }),
      assistant("second", {
        output_tokens: 2,
        cache_read_input_tokens: 120,
        cache_creation_input_tokens: 40,
      }),
      assistant("third", {
        output_tokens: 9,
        cache_creation_input_tokens: 195,
        cache_creation: {
          ephemeral_5m_input_tokens: 100,
          ephemeral_1h_input_tokens: 95,
        },
      }),
    ]);
    const [first, second, third] = ledger.requests;
    expect(first).toMatchObject({
      usageLines: [1, 2],
      units: { output: 5 },
      parts: { overhead: { cache_write_unknown: 120 } },
    });
    expect(second).toMatchObject({
      carryReason: CarryReason.Continuous,
      parts: { carry: { cache_read: 120 } },
    });
    expect(third).toMatchObject({
      carryReason: CarryReason.Rebuild,
      parts: {
        carry: { cache_write_5m: 82, cache_write_1h: 78 },
        own: { cache_write_5m: 18, cache_write_1h: 17 },
      },
    });
    expect(ledger.totals.output).toBe(16);
    expect(reconciliationErrors(ledger)).toEqual([]);
  });

  it("uses the assistant chain when the first request log arrives before compaction", async () => {
    const ledger = await read(Harness.Claude, [
      assistant("setup", { cache_creation_input_tokens: 40 }),
      assistant("old", {
        cache_read_input_tokens: 40,
        cache_creation_input_tokens: 210,
      }),
      { type: "api-request", id: "logged-new", tail: ["hash"] },
      { type: "system", subtype: "compact_boundary", compactMetadata: {} },
      assistant("new", {
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 75,
        output_tokens: 10,
      }),
      assistant("following", { cache_read_input_tokens: 75 }),
    ]);
    expect(ledger.compactionsUnmeasured).toBe(1);
    expect(ledger.requests[2]).toMatchObject({
      carryReason: CarryReason.Compaction,
      parts: {
        carry: { cache_write_unknown: 40 },
        own: { cache_write_unknown: 35 },
      },
    });
    expect(ledger.requests[3]).toMatchObject({
      carryReason: CarryReason.Continuous,
    });
    expect(reconciliationErrors(ledger)).toEqual([]);
  });

  it("records the measured cache jump without inventing a write request", async () => {
    const ledger = await read(Harness.Claude, [
      assistant("before", {
        output_tokens: 15,
        cache_read_input_tokens: 180,
        cache_creation_input_tokens: 20,
      }),
      assistant("jump", {
        input_tokens: 3,
        output_tokens: 9,
        cache_read_input_tokens: 215,
        cache_creation_input_tokens: 5,
      }),
      assistant("continuous", {
        output_tokens: 3,
        cache_read_input_tokens: 220,
      }),
    ]);
    expect(ledger.requests).toHaveLength(3);
    expect(ledger.requests[0]?.unledgeredCacheRead).toBeUndefined();
    expect(ledger.requests[1]).toMatchObject({
      carryReason: CarryReason.Unledgered,
      unledgeredCacheRead: 15,
      units: { cache_read: 215, cache_write_unknown: 5 },
      parts: { carry: { cache_read: 215 }, own: { cache_write_unknown: 5 } },
    });
    expect(ledger.requests[2]?.unledgeredCacheRead).toBeUndefined();
    expect(ledger.totals.cache_write_unknown).toBe(25);
    expect(reconciliationErrors(ledger)).toEqual([]);
  });

  it("uses retained request hashes to retain only the shared part of a shrinking context", async () => {
    const result = await read(Harness.Claude, [
      assistant("setup", { cache_creation_input_tokens: 40 }),
      {
        type: "api-request",
        id: "before",
        shapeHash: "shape",
        tail: ["one", "two", "three"],
      },
      {
        ...assistant("old", {
          cache_read_input_tokens: 40,
          cache_creation_input_tokens: 210,
        }),
        requestRef: "before",
      },
      {
        type: "api-request",
        id: "after",
        base: "before",
        keep: 1,
        shapeHash: "shape",
        tail: ["new-a", "new-b", "new-c"],
      },
      {
        ...assistant("new", {
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 120,
        }),
        requestRef: "after",
      },
    ]);
    expect(result.requests[2]).toMatchObject({
      carryReason: CarryReason.Shrink,
      parts: {
        carry: { cache_write_unknown: 60 },
        own: { cache_write_unknown: 60 },
      },
    });
    expect(reconciliationErrors(result)).toEqual([]);
  });

  it("marks the first usage whose parent chain passed through an out of order compaction boundary", async () => {
    const result = await read(Harness.Claude, [
      {
        ...assistant("setup", { cache_creation_input_tokens: 40 }),
        uuid: "initial",
      },
      {
        ...assistant("old", {
          cache_read_input_tokens: 40,
          cache_creation_input_tokens: 210,
        }),
        uuid: "before",
      },
      {
        ...assistant("new", { cache_creation_input_tokens: 80 }),
        uuid: "new",
        parentUuid: "summary",
      },
      {
        type: "system",
        subtype: "compact_boundary",
        uuid: "summary",
        logicalParentUuid: "before",
      },
      {
        ...assistant("later", { cache_read_input_tokens: 80 }),
        parentUuid: "new",
      },
    ]);
    expect(result.requests.map(({ compacted }) => compacted)).toEqual([
      false,
      false,
      true,
      false,
    ]);
    expect(reconciliationErrors(result)).toEqual([]);
  });

  it("marks only the native Codex response named by each compaction receipt", async () => {
    const result = await read(Harness.Codex, [
      {
        type: "token_usage_record",
        payload: { response_id: "worked", usage: { input_tokens: 16 } },
      },
      { type: "compacted", payload: { replacement_history: [] } },
      {
        type: "token_usage_record",
        payload: { response_id: "actual-compact", usage: { input_tokens: 8 } },
      },
      {
        type: "compacted",
        payload: {
          replacement_history: [],
          compaction_response_id: "actual-compact",
        },
      },
    ]);
    expect(result.requests.map(({ id, role }) => [id, role])).toEqual([
      ["worked", undefined],
      ["actual-compact", "compaction"],
    ]);
    expect(result.compactionsUnmeasured).toBe(1);
    expect(reconciliationErrors(result)).toEqual([]);
  });

  it("applies measured message passes and prices advisor units independently", async () => {
    const ledger = await read(Harness.Claude, [
      assistant("request", {
        input_tokens: 12,
        cache_read_input_tokens: 120,
        cache_creation_input_tokens: 150,
        output_tokens: 18,
        iterations: [
          {
            type: "message",
            input_tokens: 5,
            cache_read_input_tokens: 0,
            cache_creation_input_tokens: 120,
            output_tokens: 10,
          },
          {
            type: "advisor_message",
            model: "advisor-model",
            input_tokens: 50,
            output_tokens: 5,
          },
          {
            type: "message",
            input_tokens: 7,
            cache_read_input_tokens: 120,
            cache_creation_input_tokens: 30,
            output_tokens: 8,
          },
        ],
      }),
      assistant("next", { cache_read_input_tokens: 150 }),
    ]);
    expect(ledger.requests).toMatchObject([
      {
        id: "request",
        fullPromptTokens: 125,
        parts: {
          overhead: { cache_write_unknown: 120 },
          carry: { cache_read: 120 },
          own: { cache_write_unknown: 30 },
        },
      },
      {
        id: "request:advisor:1",
        ownerId: "request",
        model: "advisor-model",
        units: { input: 50, output: 5 },
      },
      { id: "next", carryReason: CarryReason.Continuous },
    ]);
    expect(reconciliationErrors(ledger)).toEqual([]);
  });

  it("bills model-stamped main iterations only as part of the main request", async () => {
    const ledger = await read(Harness.Claude, [
      assistant("main", {
        input_tokens: 6,
        output_tokens: 5,
        iterations: [
          {
            type: "message",
            model: "main-model",
            usage: { input_tokens: 2, output_tokens: 3 },
          },
          {
            type: "message",
            model: "main-model",
            usage: { input_tokens: 4, output_tokens: 2 },
          },
          {
            type: "advisor_message",
            model: "advisor-model",
            usage: { output_tokens: 3 },
          },
          { model: "legacy-advisor", usage: { output_tokens: 4 } },
        ],
      }),
    ]);
    expect(ledger.requests.map(({ id, units }) => ({ id, units }))).toEqual([
      { id: "main", units: { input: 6, output: 5 } },
      { id: "main:advisor:2", units: { output: 3 } },
      { id: "main:advisor:3", units: { output: 4 } },
    ]);
    expect(ledger.totals).toEqual({ input: 6, output: 12 });
    expect(reconciliationErrors(ledger)).toEqual([]);
  });

  it("keeps measured model and cache-lifetime units when Claude reports nullable cache totals", async () => {
    const ledger = await read(Harness.Claude, [
      assistant("uncached", {
        input_tokens: 9,
        output_tokens: 4,
        cache_read_input_tokens: null,
        cache_creation_input_tokens: null,
      }),
      assistant("known-lifetimes", {
        input_tokens: 6,
        output_tokens: 3,
        cache_read_input_tokens: null,
        cache_creation_input_tokens: null,
        cache_creation: {
          ephemeral_5m_input_tokens: 19,
          ephemeral_1h_input_tokens: 2,
        },
      }),
      assistant("bad-cache-value", {
        input_tokens: 1,
        output_tokens: 1,
        cache_creation_input_tokens: "0",
      }),
    ]);
    expect(ledger.requests.map(({ id, units }) => ({ id, units }))).toEqual([
      { id: "uncached", units: { input: 9, output: 4 } },
      {
        id: "known-lifetimes",
        units: { input: 6, output: 3, cache_write_5m: 19, cache_write_1h: 2 },
      },
    ]);
    expect(ledger.diagnostics).toMatchObject({
      [DiagnosticReason.InvalidUsage]: 1,
    });
    expect(reconciliationErrors(ledger)).toEqual([]);
  });

  it.each([undefined, 2])(
    "uses only the request-level search count %s",
    async (searches) => {
      const ledger = await read(Harness.Claude, [
        assistant("main", {
          input_tokens: 3,
          output_tokens: 5,
          server_tool_use:
            searches === undefined
              ? undefined
              : { web_search_requests: searches },
          iterations: [
            {
              type: "message",
              usage: {
                input_tokens: 1,
                output_tokens: 2,
                server_tool_use: { web_search_requests: 1 },
              },
            },
            {
              type: "message",
              usage: {
                input_tokens: 2,
                output_tokens: 3,
                server_tool_use: { web_search_requests: 4 },
              },
            },
          ],
        }),
      ]);
      const expected =
        searches === undefined
          ? { input: 3, output: 5 }
          : { input: 3, output: 5, web_search: searches };
      expect(ledger.requests[0]?.parts.own).toEqual(expected);
      expect(ledger.totals).toEqual(expected);
      expect(reconciliationErrors(ledger)).toEqual([]);
    }
  );

  it("accounts for legacy counter deltas, then uses native rows without charging the echo", async () => {
    const ledger = await read(Harness.Codex, [
      counter(12, 3),
      counter(12, 3),
      counter(20, 4),
      {
        type: "token_usage_record",
        payload: {
          response_id: "native",
          usage: { input_tokens: 10, output_tokens: 8, cached_input_tokens: 6 },
          thread_token_usage: {
            input_tokens: 30,
            output_tokens: 12,
            cached_input_tokens: 6,
          },
        },
      },
      counter(30, 12, 6),
      {
        type: "token_usage_record",
        payload: {
          response_id: "native",
          usage: { input_tokens: 10, output_tokens: 8, cached_input_tokens: 6 },
        },
      },
      {
        type: "token_usage_record",
        payload: {
          response_id: "compact",
          request_kind: "compaction",
          usage: { input_tokens: 13, output_tokens: 7 },
        },
      },
      {
        type: "compacted",
        payload: { replacement_history: [], compaction_response_id: "compact" },
      },
    ]);
    expect(ledger.requests).toMatchObject([
      {
        id: "counter:1",
        source: UsageSource.Counter,
        units: { input: 12, output: 3 },
      },
      { id: "counter:3", units: { input: 8, output: 1 } },
      {
        id: "native",
        units: { input: 4, cache_read: 6, output: 8 },
        usageLines: [4, 6],
      },
      { id: "compact", role: "compaction", units: { input: 13, output: 7 } },
    ]);
    expect(ledger.compactionsUnmeasured).toBe(0);
    expect(reconciliationErrors(ledger)).toEqual([]);
  });

  it.each([
    { priorSample: true, measured: [3, 3] },
    { priorSample: false, measured: [3] },
  ])(
    "reads a legacy resume with a prior cumulative sample of $priorSample",
    async ({ priorSample, measured }) => {
      const start = { type: "session_meta", payload: { id: "resumed-thread" } };
      const ledger = await read(Harness.Codex, [
        start,
        {
          type: "token_usage_record",
          payload: {
            response_id: "observed-native",
            usage: { input_tokens: 5, output_tokens: 2 },
            thread_token_usage: priorSample
              ? { input_tokens: 5, output_tokens: 2 }
              : undefined,
          },
        },
        start,
        counter(8, 3),
        counter(11, 4),
      ]);
      expect(
        ledger.requests.map((request) => [request.process, request.units.input])
      ).toEqual([[0, 5], ...measured.map((input) => [1, input])]);
      expect(ledger.totals.input).toBe(
        5 + measured.reduce((total, next) => total + next, 0)
      );
      expect(ledger.counterBaselinesUnmeasured).toBe(priorSample ? 0 : 1);
      expect(reconciliationErrors(ledger)).toEqual([]);
    }
  );

  it("names the missing legacy compaction charge and keeps fresh deltas after a counter reset", async () => {
    const ledger = await read(Harness.Codex, [
      counter(10, 2),
      { type: "compacted", payload: {} },
      counter(1, 1),
      counter(9, 3),
    ]);
    expect(ledger.compactionsUnmeasured).toBe(1);
    expect(ledger.counterResets).toBe(1);
    expect(ledger.requests[1]).toMatchObject({
      units: { input: 8, output: 2 },
      compacted: true,
    });
    expect(reconciliationErrors(ledger)).toEqual([]);
  });

  it("preserves first request time and uses surrounding observed stamps across UTC midnight", async () => {
    const ledger = await read(Harness.Claude, [
      assistant("early", { output_tokens: 20 }),
      {
        ...assistant("first", { output_tokens: 3 }),
        timestamp: "2026-01-01T23:59:59Z",
      },
      {
        ...assistant("first", { output_tokens: 9 }),
        timestamp: "2026-01-02T00:00:00Z",
      },
      assistant("late", { output_tokens: 2 }),
    ]);
    expect(
      ledger.requests.map(({ day, timeSource }) => [day, timeSource])
    ).toEqual([
      ["2026-01-01", TimeSource.Later],
      ["2026-01-01", TimeSource.Request],
      ["2026-01-02", TimeSource.Earlier],
    ]);
  });

  it("charges a measured reset-side request and starts cumulative deltas from its fresh baseline", async () => {
    const reset = counter(7, 3);
    const ledger = await read(Harness.Codex, [
      counter(40, 20),
      {
        ...reset,
        payload: {
          ...reset.payload,
          info: {
            ...reset.payload.info,
            last_token_usage: {
              input_tokens: 7,
              output_tokens: 3,
              cached_input_tokens: 0,
            },
          },
        },
      },
      counter(12, 4),
    ]);
    expect(ledger.requests.map(({ units }) => units.input)).toEqual([40, 7, 5]);
    expect(ledger.totals).toMatchObject({ input: 52, output: 24 });
    expect(ledger.counterResets).toBe(1);
    expect(reconciliationErrors(ledger)).toEqual([]);
  });

  it("rebuilds the same ledger at every raw UTF-8 split through Codex counters", async () => {
    const rows = [
      { type: "session_meta", payload: { id: "test-thread" } },
      { type: "turn_context", payload: { model: "example", cwd: "/résumé" } },
      counter(10, 2),
      counter(20, 8),
    ];
    const jsonl = Buffer.from(
      rows.map((row) => JSON.stringify(row)).join("\n")
    );
    const expected = await read(Harness.Codex, rows);
    expect(
      expected.requests.map(({ firstLine, cwd }) => [firstLine, cwd])
    ).toEqual([
      [3, "/résumé"],
      [4, "/résumé"],
    ]);
    expect(expected.totals.input).toBe(20);
    for (let i = 0; i <= jsonl.length; i += 1) {
      const cursor = new TranscriptCursor();
      const builder = new LedgerBuilder(Harness.Codex);
      for (const record of cursor.append(jsonl.subarray(0, i))) {
        builder.observe(record);
      }
      builder.finish();
      for (const record of cursor.append(jsonl.subarray(i))) {
        builder.observe(record);
      }
      for (const record of cursor.finish()) {
        builder.observe(record);
      }
      expect(builder.finish()).toEqual(expected);
    }
    expect(splitWhole(5, [1, 1, 1])).toEqual([2, 2, 1]);
  });

  it("breaks true remainder ties in appearance order for unequal whole weights", () => {
    expect(splitWhole(40, [8, 5, 2])).toEqual([22, 13, 5]);
    expect(splitWhole(40, [2, 5, 8])).toEqual([6, 13, 21]);
    expect(splitWhole(Number.MAX_SAFE_INTEGER, [2, 2])).toEqual([
      4_503_599_627_370_496, 4_503_599_627_370_495,
    ]);
  });
});

function assistant(id: string, usage: Record<string, unknown>) {
  return { type: "assistant", message: { id, model: "example-model", usage } };
}

function counter(input: number, output: number, cached = 0) {
  return {
    type: "event_msg",
    payload: {
      type: "token_count",
      info: {
        total_token_usage: {
          input_tokens: input,
          output_tokens: output,
          cached_input_tokens: cached,
        },
      },
    },
  };
}

function read(harness: Harness, rows: readonly unknown[]) {
  const records: AsyncIterable<TranscriptRecord> = readLines(
    rows.map((row) => JSON.stringify(row)),
    { harness }
  );
  return buildLedger(records, harness);
}

function reconciliationErrors(ledger: Awaited<ReturnType<typeof read>>) {
  const errors: string[] = [];
  for (const kind of tokenKinds) {
    let total = 0;
    for (const { id, parts, units } of ledger.requests) {
      const count =
        (parts.carry[kind] ?? 0) +
        (parts.own[kind] ?? 0) +
        (parts.overhead[kind] ?? 0);
      if (count !== (units[kind] ?? 0)) {
        errors.push(`${id}/${kind}`);
      }
      total += count;
    }
    if (total !== (ledger.totals[kind] ?? 0)) {
      errors.push(kind);
    }
  }
  return errors;
}
