import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hook, Transcript } from "../../test-fixtures/claude-launch.ts";
import { runCorpus } from "../corpus.ts";
import { Remainder } from "../recipient.ts";
import { Detector } from "./detectors.ts";

describe("payer isolation for worker prompt evidence", () => {
  it.each([
    "one exact use and another independent save",
    "both saved the prompt",
    "the other save partially matches the prompt",
    "the server changed the apparent exact body",
    "the other save did not return its full body",
    "an opaque action precedes the saves",
    "the prompt matches only a later turn",
    "parent sent a different prompt",
    "a read provides the body independently",
  ])(
    "keeps the separately launched worker outside the payment with %s",
    async (scenario) => {
      const dir = await mkdtemp(join(tmpdir(), "attribution-worker-prompt-"));
      const starts = join(dir, "starts");
      try {
        await mkdir(starts);
        const prompt = "Use OrchidClock on the exhibition placard.";
        const parent = new Transcript("parent");
        parent.user("Delegate the display update.");
        const callAt = parent.time;
        const start = callAt + 1;
        parent.call(
          "Bash",
          {
            command:
              scenario === "parent sent a different prompt"
                ? "claude -p 'Review the exhibition.'"
                : `claude -p '${prompt}'`,
          },
          "The display was updated.",
          25
        );
        const child = new Transcript("child");
        child.time = start;
        if (scenario === "the prompt matches only a later turn") {
          child.user("Explore the existing display layout.");
        }
        child.user(prompt);
        if (scenario === "a read provides the body independently") {
          child.call("Read", { file_path: "/synthetic/prompt.txt" }, prompt);
        }
        if (scenario === "an opaque action precedes the saves") {
          child.call("Bash", { command: "./sync-display" }, "Finished");
        }
        child.create(
          "PRD-92",
          prompt,
          scenario === "the server changed the apparent exact body"
            ? "Design the invitation."
            : prompt
        );
        const independent = secondBody(scenario, prompt);
        child.create(
          "PRD-12",
          independent,
          scenario === "the other save did not return its full body"
            ? undefined
            : independent
        );
        child.answer("The display was updated.");
        await Promise.all([
          writeFile(join(dir, "parent.jsonl"), parent.jsonl()),
          writeFile(join(dir, "child.jsonl"), child.jsonl()),
          writeFile(
            join(starts, "parent.json"),
            JSON.stringify(hook("parent", 0, 10, []))
          ),
          writeFile(
            join(starts, "child.json"),
            JSON.stringify(hook("child", start, 20, [{ pid: 10, start: 100 }]))
          ),
        ]);
        const run = (detectors: readonly Detector[]) =>
          Array.fromAsync(
            runCorpus([dir], { detectors, startDirectory: starts })
          );
        const previous = await run([]);
        const candidate = await run([Detector.ChildPromptUse]);
        const launchRequest = `msg_parent:line:${callAt}`;
        const baselineRow = previous.find(
          ({ request_id: id }) => id === launchRequest
        );
        const updatedRow = candidate.find(
          ({ request_id: id }) => id === launchRequest
        );
        expect(baselineRow?.predicted_destination).toEqual([Remainder.Unknown]);
        expect(updatedRow).toEqual(baselineRow);
        expect(
          updatedRow?.allocations.map(({ units }) => units.output)
        ).toEqual([20]);
        expect(
          candidate.filter(({ session_id: id }) => id === "child")
        ).toEqual(previous.filter(({ session_id: id }) => id === "child"));
      } finally {
        await rm(dir, { recursive: true });
      }
    }
  );
});

function secondBody(scenario: string, prompt: string): string {
  if (scenario === "both saved the prompt") {
    return prompt;
  }
  if (scenario === "the other save partially matches the prompt") {
    return "Use OrchidClock on the adjacent handout.";
  }
  return "Use PineGlass on the invitation.";
}
