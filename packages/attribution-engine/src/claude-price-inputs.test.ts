import { describe, expect, it } from "vitest";
import { attribute } from "./attribution.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { rowCoordinates } from "./result-row.ts";

describe("price-free provider facts", () => {
  it("retains distinct service tiers on two same-speed Claude requests", async () => {
    const model = "example";
    const input = ["standard", "priority"].map((serviceTier, index) =>
      JSON.stringify({
        type: "assistant",
        sessionId: "prices",
        timestamp: "2026-01-01T12:00:00Z",
        message: {
          id: `sample-${index}`,
          model,
          usage: { output_tokens: 7, speed: "fast", service_tier: serviceTier },
        },
      })
    );
    const graph = await buildFlow(
      readLines(input, { harness: Harness.Claude }),
      Harness.Claude
    );
    const result = attribute(graph);
    const encode = rowCoordinates(graph, {
      session: "prices",
      thread: "prices",
      basename: "prices.jsonl",
    });
    expect(result.rows.map(encode)).toMatchObject([
      {
        model,
        pricing_tier: "fast",
        speed: "fast",
        service_tier: "standard",
        units: { output: 7 },
      },
      {
        model,
        pricing_tier: "fast",
        speed: "fast",
        service_tier: "priority",
        units: { output: 7 },
      },
    ]);
    expect(result.dailyTotals).toMatchObject([
      {
        model,
        pricingTier: "fast",
        speed: "fast",
        serviceTier: "standard",
        units: { output: 7 },
      },
      {
        model,
        pricingTier: "fast",
        speed: "fast",
        serviceTier: "priority",
        units: { output: 7 },
      },
    ]);
  });
});
