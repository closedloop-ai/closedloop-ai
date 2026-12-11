import { describe, expect, it } from "vitest";
import { buildLedger } from "./ledger.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";

describe("unpriced native measurements", () => {
  it("distinguishes missing advisor usage, measured zero and a future token kind", async () => {
    const input = [
      JSON.stringify({
        type: "assistant",
        uuid: "first-pass",
        sessionId: "root",
        message: {
          id: "main",
          model: "test-model",
          content: [{ type: "text", text: "Done." }],
          usage: {
            output_tokens: 3,
            grounding_input_tokens: 9,
            grounding_output_tokens: 0,
            total_tokens: 12,
            iterations: [
              { type: "advisor_message", model: "missing-model" },
              {
                type: "advisor_message",
                model: "measured-model",
                output_tokens: 0,
              },
            ],
          },
        },
      }),
    ];
    const ledger = await buildLedger(
      readLines(input, { harness: Harness.Claude }),
      Harness.Claude
    );
    expect(ledger).toMatchObject({
      diagnostics: { missing_advisor_usage: 1, unknown_measured_usage: 1 },
      missingAdvisors: [
        {
          id: "main:advisor:0",
          ownerId: "main",
          model: "missing-model",
          line: 1,
        },
      ],
      unfamiliarObservations: [
        {
          id: "main",
          units: [
            { name: "grounding_input_tokens", count: 9 },
            { name: "grounding_output_tokens", count: 0 },
          ],
        },
      ],
      totals: { output: 3 },
      requests: [
        { id: "main" },
        { id: "main:advisor:1", units: { output: 0 } },
      ],
    });
  });
});
