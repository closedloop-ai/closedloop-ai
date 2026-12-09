import { describe, expect, it } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { allocationTotals, attribute } from "./attribution.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { Remainder } from "./recipient.ts";
import { SegmentTape } from "./segment-tape.ts";

describe("Daveth's aligned write rule (2026-12-03)", () => {
  it("distinguishes a final chat response from an incomplete capture", async () => {
    const capture = new Transcript("chat-review", 20, "/synthetic/repo");
    capture.user("Review https://github.com/example/display/pull/41.");
    capture.call(
      "Bash",
      {
        command:
          "gh pr view https://github.com/example/display/pull/41 --json number,url",
      },
      JSON.stringify({
        number: 41,
        url: "https://github.com/example/display/pull/41",
      })
    );
    capture.answer("One caption needs revision.", "end_turn");
    const rows = capture.jsonl().trim().split("\n");
    const incomplete = await replay(rows.slice(0, -1));
    expect(incomplete.rows[0]?.allocations).toMatchObject([
      { recipient: { kind: Remainder.Unknown }, units: { output: 20 } },
    ]);
    const finished = await replay(rows);
    expect(
      finished.rows.map(({ allocations }) =>
        allocations.map(({ recipient }) => recipient)
      )
    ).toEqual([[{ kind: Remainder.Other }], [{ kind: Remainder.Other }]]);
    expect(allocationTotals(finished.rows)).toEqual(finished.totals);
  });

  it.each([
    { phase: "commentary", expected: Remainder.Unknown },
    { phase: "final_answer", expected: Remainder.Other },
  ])(
    "uses the Codex $phase boundary to settle chat-only work",
    async ({ phase, expected }) => {
      const repo = "https://github.com/example/display/pull/41";
      const lines = [
        {
          type: "session_meta",
          payload: { id: "chat-review-codex", cwd: "/synthetic/repo" },
        },
        {
          type: "event_msg",
          payload: { type: "user_message", message: `Review ${repo}.` },
        },
        {
          type: "response_item",
          payload: {
            type: "function_call",
            name: "exec_command",
            call_id: "check",
            response_id: "paid-review",
            arguments: JSON.stringify({
              cmd: `gh pr view ${repo} --json number,url`,
            }),
          },
        },
        {
          type: "response_item",
          payload: {
            type: "function_call_output",
            call_id: "check",
            output: JSON.stringify({ number: 41, url: repo }),
          },
        },
        {
          type: "response_item",
          payload: {
            type: "message",
            role: "assistant",
            phase,
            response_id: "paid-review",
            content: "One caption needs revision.",
          },
        },
        {
          type: "token_usage_record",
          payload: {
            response_id: "paid-review",
            usage: { output_tokens: 20 },
          },
        },
      ].map((record) => JSON.stringify(record));
      const result = await replay(lines, Harness.Codex);
      expect(result.rows[0]?.allocations).toMatchObject([
        { recipient: { kind: expected }, units: { output: 20 } },
      ]);
    }
  );

  it("keeps a captured write and leaves truncated active work unresolved", async () => {
    const capture = new Transcript("truncated-outcome", 20, "/synthetic/repo");
    capture.user("Save the display plan.");
    capture.create("PLN-51", "Update display.");
    capture.user("Fix ISS-510.");
    capture.answer("I am reading the current implementation.");
    const result = await replay([
      ...capture.jsonl().trim().split("\n"),
      '{"type":"user"',
    ]);
    expect(
      result.rows.map(({ allocations }) => allocations[0]?.recipient)
    ).toEqual([
      { kind: ArtifactKind.Document, id: "PLN-51" },
      { kind: Remainder.Unknown },
    ]);
    expect(allocationTotals(result.rows)).toEqual(result.totals);
  });

  it("replays a pending issue mutation when the exact result arrives", async () => {
    const capture = new Transcript("pending-issue", 20, "/synthetic/repo");
    capture.user("Mark ISS-510 done.");
    const id = capture.begin("mcp__closedloop__update-feature", {
      slug: "ISS-510",
      expectedStatus: "IN_PROGRESS",
      status: "DONE",
    });
    const pending = await replay(capture.jsonl().trim().split("\n"));
    expect(pending.rows[0]?.allocations).toMatchObject([
      { recipient: { kind: Remainder.Unknown }, units: { output: 20 } },
    ]);
    capture.result(
      id,
      JSON.stringify({
        slug: "ISS-510",
        status: "DONE",
        operationReceipt: { operationId: "clop_status", outcome: "committed" },
      })
    );
    const settled = await replay(capture.jsonl().trim().split("\n"));
    expect(settled.rows[0]?.request.id).toBe(pending.rows[0]?.request.id);
    expect(settled.rows[0]?.allocations).toMatchObject([
      {
        recipient: { kind: ArtifactKind.Issue, id: "ISS-510" },
        units: { output: 20 },
      },
    ]);
    expect(allocationTotals(settled.rows)).toEqual(settled.totals);
  });
});

async function replay(
  lines: readonly string[],
  harness: Harness = Harness.Claude
) {
  const segmentTape = new SegmentTape();
  const graph = await buildFlow(
    readLines(lines, { segmentTape, harness }),
    harness
  );
  graph.segments = segmentTape.finish();
  return attribute(graph);
}
