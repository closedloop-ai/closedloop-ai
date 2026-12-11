import { describe, expect, it } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { attribute } from "./attribution.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { Remainder } from "./recipient.ts";

describe("affirmative task scope", () => {
  it.each([
    {
      prompt:
        "Build the local example.\nISS-400 documents a separate incident.",
      target: Remainder.Unknown,
    },
    {
      prompt: "Please audit the test harness; QA previously compared ISS-400.",
      target: Remainder.Unknown,
    },
    {
      prompt: "Background reference: ISS-400. Verify the checklist.",
      target: Remainder.Unknown,
    },
    {
      prompt: "Could you fix ISS-400? The local example can wait.",
      target: "ISS-400",
    },
    { prompt: "Fix the failure described in ISS-400.", target: "ISS-400" },
    {
      prompt:
        "Review https://github.com/example/layout/pull/17. The display can wait.",
      target: "17",
    },
  ])("uses scope $target for $prompt", async ({ prompt, target }) => {
    const capture = new Transcript("task-scope");
    capture.user(prompt);
    capture.call(
      "Read",
      { path: "/synthetic/readme.txt" },
      "A note about pixel alignment."
    );
    const graph = await buildFlow(
      readLines(capture.jsonl().trim().split("\n")),
      Harness.Claude
    );
    const allocation = attribute(graph).rows[0]?.allocations[0];
    expect(allocation?.units).toEqual({ output: 20 });
    expect(graph.nodes.at(-1)?.scope?.id ?? Remainder.Unknown).toBe(target);
    expect(allocation?.recipient.kind).toBe(Remainder.Unknown);
  });
});
