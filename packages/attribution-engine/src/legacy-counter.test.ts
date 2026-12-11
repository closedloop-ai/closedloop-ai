import { describe, expect, it } from "vitest";
import { buildLedger } from "./ledger.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";

describe("legacy counter boundaries", () => {
  it("preserves the first known request delta and admits a distinct counter after a native echo", async () => {
    const legacy = rawCounter(100, 5);
    const native = {
      type: "token_usage_record",
      payload: {
        response_id: "r1",
        usage: { input_tokens: 7 },
        thread_token_usage: { input_tokens: 107 },
      },
    };
    const echo = rawCounter(107, 7, "r1");
    const later = rawCounter(110, 3, "r2");
    const raw = [
      legacy,
      native,
      echo,
      echo,
      later,
      { type: "compacted", payload: {} },
    ];
    const facts = await buildLedger(
      readLines(
        raw.map((item) => JSON.stringify(item)),
        { harness: Harness.Codex }
      ),
      Harness.Codex
    );
    expect(facts.requests.map(({ id, units }) => [id, units.input])).toEqual([
      ["counter:1", 5],
      ["r1", 7],
      ["r2", 3],
    ]);
    expect(facts).toMatchObject({
      counterBaselinesUnmeasured: 1,
      compactionsUnmeasured: 1,
      totals: { input: 15 },
    });
  });
});

function rawCounter(total: number, last: number, responseId?: string) {
  return {
    type: "event_msg",
    payload: {
      type: "token_count",
      response_id: responseId,
      info: {
        total_token_usage: { input_tokens: total },
        last_token_usage: { input_tokens: last },
      },
    },
  };
}
