import { describe, expect, it } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { allocationTotals, attribute } from "./attribution.ts";
import { RebuildCause } from "./cache-rebuild.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { CarryReason } from "./ledger-math.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { Remainder } from "./recipient.ts";
import { rowCoordinates } from "./result-row.ts";
import { SegmentTape } from "./segment-tape.ts";
import { decode, object } from "./transcript-fields.ts";

describe("Daveth's aligned write rule (2026-12-03)", () => {
  it.each([
    {
      outcome: "write",
      recipient: { kind: ArtifactKind.Document, id: "PLN-52" },
    },
    { outcome: "finished", recipient: { kind: Remainder.Other } },
    { outcome: "cutoff", recipient: { kind: Remainder.Unknown } },
  ])(
    "itemizes six rebuilt units after a $outcome",
    async ({ outcome, recipient }) => {
      const capture = new Transcript("rebuild", 4, "/synthetic/repo");
      capture.user("Save the display plan.");
      capture.create("PLN-51", "Display caption.");
      capture.user("Review the service plan.");
      if (outcome === "write") {
        capture.create("PLN-52", "Service names.");
      } else {
        capture.call(
          "Read",
          { file_path: "/synthetic/repo/service.ts" },
          "const name = 'Service';"
        );
        if (outcome === "finished") {
          capture.answer("The name matches.", "end_turn");
        }
      }
      const lines = capture.jsonl().trim().split("\n");
      addUsage(lines, 1, { output_tokens: 4, cache_creation_input_tokens: 6 });
      addUsage(lines, 4, {
        output_tokens: 4,
        cache_creation_input_tokens: 7,
        cache_read_input_tokens: 7,
        iterations: [
          { type: "message", output_tokens: 2, cache_creation_input_tokens: 7 },
          { type: "message", output_tokens: 2, cache_read_input_tokens: 7 },
        ],
      });
      const tape = new SegmentTape();
      const graph = await buildFlow(
        readLines(
          [
            ...lines.slice(0, 3),
            JSON.stringify({ type: "session_start", sessionId: "rebuild" }),
            ...lines.slice(3),
          ],
          { segmentTape: tape }
        ),
        Harness.Claude
      );
      graph.segments = tape.finish();
      expect(graph.ledger.threads.at(-1)?.resumed).toBe(true);
      const attributed = attribute(graph);
      const row = attributed.rows[1];
      expect(row).toBeDefined();
      if (!row) {
        return;
      }
      const result = rowCoordinates(graph, {
        basename: "rebuild.jsonl",
        session: "rebuild",
        thread: "rebuild",
      })(row);
      expect(result.carry_reason).toBe(CarryReason.Continuous);
      expect(result.rebuild).toMatchObject({
        units: { cache_write_unknown: 6 },
        inferred: true,
        allocations: [{ recipient, units: { cache_write_unknown: 6 } }],
      });
      expect(
        row.allocations.find((item) => item.recipient.kind === recipient.kind)
          ?.units.cache_write_unknown
      ).toBeGreaterThanOrEqual(6);
      expect(allocationTotals(attributed.rows)).toEqual(attributed.totals);
    }
  );
  it.each([
    { mode: "recorded miss", rebuilt: true, hasLog: true },
    { mode: "missing log", rebuilt: true, hasLog: false },
    { mode: "long idle with a full hit", rebuilt: false, hasLog: true },
  ])(
    "keeps context IDs and separates observed signals for $mode",
    async ({ rebuilt, hasLog }) => {
      const c = new Transcript("logged-rebuild", 4, "/synthetic/repo");
      c.user("Save the display plan.");
      c.create("PLN-51", "Display caption.");
      c.time += 3700;
      c.user("Save the service plan.");
      c.create("PLN-52", "Service names.");
      const lines = c.jsonl().trim().split("\n");
      addUsage(
        lines,
        1,
        { output_tokens: 4, cache_creation_input_tokens: 6 },
        "old-model",
        "old-log"
      );
      addUsage(
        lines,
        4,
        rebuilt
          ? { output_tokens: 4, cache_creation_input_tokens: 7 }
          : { output_tokens: 4, cache_read_input_tokens: 6 },
        rebuilt ? "next-model" : "old-model",
        "next-log"
      );
      const logs = hasLog
        ? [
            JSON.stringify({
              type: "api-request",
              id: "old-log",
              shapeHash: "old-shape",
              tail: ["m1", "m2"],
            }),
            JSON.stringify({
              type: "api-request",
              id: "next-log",
              shapeHash: rebuilt ? "next-shape" : "old-shape",
              base: "old-log",
              keep: 1,
              tail: ["m3"],
            }),
          ]
        : [];
      const graph = await buildFlow(
        readLines([...logs, ...lines]),
        Harness.Claude
      );
      const request = graph.ledger.requests[1];
      if (!rebuilt) {
        expect(request?.rebuild).toBeUndefined();
        return;
      }
      expect(request?.rebuild).toMatchObject({
        units: { cache_write_unknown: 6 },
        inferred: true,
        causes: hasLog
          ? [
              RebuildCause.CacheMiss,
              RebuildCause.ModelChanged,
              RebuildCause.PromptShapeChanged,
            ]
          : [RebuildCause.CacheMiss, RebuildCause.ModelChanged],
        retainedIds: hasLog ? ["m1"] : undefined,
        idleMs: expect.any(Number),
      });
    }
  );
});

function addUsage(
  lines: string[],
  position: number,
  usage: Record<string, unknown>,
  model?: string,
  requestRef?: string
): void {
  const row = object(decode(lines[position] ?? ""));
  lines[position] = JSON.stringify({
    ...row,
    requestRef,
    message: { ...object(row.message), model, usage },
  });
}
