import { describe, expect, it } from "vitest";
import { buildLedger, TimeSource } from "./ledger.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";

describe("request cost instants", () => {
  it("prices the first Claude assistant identity even when usage arrives tomorrow", async () => {
    const ledger = await replay(Harness.Claude, [
      claude("2026-01-01T23:59:59Z"),
      claude("2026-01-02T00:00:01Z", 8),
    ]);
    expect(ledger.requests).toMatchObject([
      {
        id: "shared",
        time: "2026-01-01T23:59:59Z",
        day: "2026-01-01",
        timeSource: TimeSource.Request,
        units: { output: 8 },
      },
    ]);
  });

  it("uses a real Codex context stamp even when it equals the session start", async () => {
    const begin = "2026-01-01T23:59:58Z";
    const later = "2026-01-02T00:00:01Z";
    const ledger = await replay(Harness.Codex, [
      { type: "session_meta", timestamp: begin, payload: { id: "clock" } },
      { type: "turn_context", timestamp: begin, payload: { model: "example" } },
      {
        type: "token_usage_record",
        payload: { response_id: "one", usage: { output_tokens: 3 } },
      },
      { type: "turn_context", timestamp: later, payload: { model: "example" } },
    ]);
    expect(ledger.requests).toMatchObject([
      {
        id: "one",
        time: begin,
        day: "2026-01-01",
        timeSource: TimeSource.Earlier,
      },
    ]);
  });
});

function claude(timestamp: string, output?: number) {
  return {
    type: "assistant",
    timestamp,
    sessionId: "clock",
    message: {
      id: "shared",
      usage: output === undefined ? undefined : { output_tokens: output },
      content: [{ type: "text", text: "Done." }],
    },
  };
}

function replay(harness: Harness, rows: readonly unknown[]) {
  return buildLedger(
    readLines(
      rows.map((row) => JSON.stringify(row)),
      { harness }
    ),
    harness
  );
}
