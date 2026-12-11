import { expect, it } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { allocationTotals, attribute } from "./attribution.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { mergeUnits } from "./ledger-math.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness, type Units } from "./model.ts";
import { readLines } from "./reader.ts";
import { Remainder } from "./recipient.ts";
import { SegmentTape } from "./segment-tape.ts";
import { decode, object } from "./transcript-fields.ts";

it("reconciles recipient, cache lifetime, usage kind and UTC day margins", async () => {
  const capture = new Transcript("usage-breakdown", 4, "/synthetic/repo");
  capture.user("Save PLN-51.");
  capture.create("PLN-51", "Display caption.");
  capture.time += 86_400;
  capture.user("Save PLN-52.");
  capture.create("PLN-52", "Service names.");
  const lines = capture.jsonl().trim().split("\n");
  addUsage(lines, 1, {
    input_tokens: 0,
    output_tokens: 4,
    cache_creation_input_tokens: 8,
    cache_creation: {
      ephemeral_5m_input_tokens: 3,
      ephemeral_1h_input_tokens: 5,
    },
    server_tool_use: { web_search_requests: 1 },
  });
  addUsage(lines, 4, { cache_read_input_tokens: 8, output_tokens: 4 });
  const tape = new SegmentTape();
  const graph = await buildFlow(
    readLines(lines, { segmentTape: tape }),
    Harness.Claude
  );
  graph.segments = tape.finish();
  const result = attribute(graph);
  expect(result.rows[0]?.allocations).toMatchObject([
    {
      recipient: { kind: ArtifactKind.Document, id: "PLN-51" },
      usageBreakdown: {
        own: { input: 0, output: 4, web_search: 1 },
        setup: { cache_write_5m: 2, cache_write_1h: 3 },
      },
    },
    {
      recipient: { kind: ArtifactKind.Document, id: "PLN-52" },
      usageBreakdown: {
        own: { input: 0 },
        setup: { cache_write_5m: 1, cache_write_1h: 2 },
      },
    },
  ]);
  expect(result.rows[1]?.allocations).toMatchObject([
    {
      recipient: { kind: ArtifactKind.Document, id: "PLN-52" },
      usageBreakdown: { own: { output: 4 }, carry: { cache_read: 8 } },
    },
  ]);
  for (const row of result.rows) {
    for (const allocation of row.allocations) {
      expect(sum(Object.values(allocation.usageBreakdown ?? {}))).toEqual(
        allocation.units
      );
    }
  }
  expect(result.dailyTotals).toHaveLength(2);
  expect(result.dailyTotals.map(({ utcDay }) => utcDay)).toEqual(
    result.rows.map(({ request }) => request.day)
  );
  for (const day of result.dailyTotals) {
    expect(sum(Object.values(day.usageBreakdown))).toEqual(day.units);
  }
  expect(sum(result.dailyTotals.map(({ units }) => units))).toEqual(
    result.totals
  );
  expect(allocationTotals(result.rows)).toEqual(result.totals);
});

it("preserves measured zero and leaves absent usage absent in a Codex cutoff", async () => {
  const lines = [
    {
      type: "session_meta",
      timestamp: "2026-12-03T01:02:03Z",
      payload: { id: "native-usage" },
    },
    {
      type: "token_usage_record",
      payload: {
        response_id: "resp_usage",
        usage: { input_tokens: 4, cached_input_tokens: 1, output_tokens: 0 },
      },
    },
  ];
  const graph = await buildFlow(
    readLines(lines.map((line) => JSON.stringify(line))),
    Harness.Codex
  );
  const result = attribute(graph);
  expect(result.rows[0]?.allocations).toMatchObject([
    {
      recipient: { kind: Remainder.Unknown },
      units: { input: 3, cache_read: 1, output: 0 },
      usageBreakdown: {
        setup: { input: 3, cache_read: 1 },
        own: { output: 0 },
      },
    },
  ]);
  expect(
    result.rows[0]?.allocations[0]?.usageBreakdown?.own?.web_search
  ).toBeUndefined();
  expect(allocationTotals(result.rows)).toEqual(result.totals);
});

function sum(parts: readonly Units[]): Units {
  const total: Units = {};
  for (const part of parts) {
    mergeUnits(total, part);
  }
  return total;
}

function addUsage(
  lines: string[],
  index: number,
  usage: Record<string, unknown>
): void {
  const row = object(decode(lines[index] ?? ""));
  lines[index] = JSON.stringify({
    ...row,
    message: { ...object(row.message), usage },
  });
}
